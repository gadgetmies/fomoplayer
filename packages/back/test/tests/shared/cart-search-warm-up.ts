'use strict'

// Opening a cart starts its similarity search in the background, and the first plain "Find similar" on that cart takes
// the result (waiting for it while it runs) instead of searching again on a cold database cache. The background
// searches must not pile up: one per user at a time, each cart at most once per interval.

import assert = require('assert')
import { test } from 'cascade-test'

import { createCartSearchWarmer, hasDefaultCartSearchOptions } from '../../../routes/shared/cart-similarity'
import { NotFound } from '../../../routes/shared/httpErrors'

const CART_A = '41196143-6a17-4150-b5e3-e5de35766505'
const CART_B = 'b6f238b4-fcb5-4664-b928-81e06704e502'
const STORES = ['beatport', 'bandcamp']

const flush = () => new Promise((resolve) => setImmediate(resolve))

// `outcomes` gives each search call's result in order: a value resolves, an Error rejects.
type Search = NonNullable<Parameters<typeof createCartSearchWarmer>[0]>['search']
type SearchOptions = Parameters<NonNullable<Search>>[0]
type SearchResult = Awaited<ReturnType<NonNullable<Search>>>

const setup = ({ outcomes = [] }: { outcomes?: (Error | { tracks: string[]; run?: number })[] } = {}) => {
  const calls: SearchOptions[] = []
  const errors: { message: string; context: unknown }[] = []
  const pending: (() => void)[] = []
  let time = 0
  let version = 'v1'
  const { warm, take } = createCartSearchWarmer({
    cartVersion: async () => version,
    intervalMs: 1000,
    maxAgeMs: 5000,
    now: () => time,
    log: { error: (message: string, context?: unknown) => errors.push({ message, context }) },
    search: (options: SearchOptions) => {
      const outcome = outcomes[calls.length] ?? { tracks: [], run: calls.length + 1 }
      calls.push(options)
      // any: the outcomes carry only the fields the warmer reads
      return new Promise<SearchResult>((resolve, reject) =>
        pending.push(() => (outcome instanceof Error ? reject(outcome) : resolve(outcome as any))),
      )
    },
  })
  // Lets the background searches start, then finishes them one by one.
  const finishAll = async () => {
    await flush()
    while (pending.length) {
      pending.shift()!()
      await flush()
    }
  }
  const changeCart = () => (version = 'v2')
  return { warm, take, calls, errors, finishAll, changeCart, advance: (ms: number) => (time += ms) }
}

test({
  'the front end’s plain Find similar request has the default options': () => {
    assert.strictEqual(hasDefaultCartSearchOptions({ onlyNew: 'true' }), true)
    assert.strictEqual(hasDefaultCartSearchOptions({ onlyNew: 'true', addedSince: '', misses: '' }), true)
    assert.strictEqual(hasDefaultCartSearchOptions({}), true)
  },

  'a search with changed options does not have the default options': () => {
    for (const options of [
      { onlyNew: 'false' },
      { onlyNew: 'true', k: '3' },
      { onlyNew: 'true', newArtistsOnly: 'true' },
      { onlyNew: 'true', misses: '12,13' },
      { onlyNew: 'true', addedSince: '2026-12-01' },
    ]) {
      assert.strictEqual(hasDefaultCartSearchOptions(options), false, JSON.stringify(options))
    }
  },

  'runs the cart search with the same query as Find similar': async () => {
    const { warm, calls, finishAll } = setup()
    warm(2, CART_A, { stores: STORES })
    await finishAll()
    assert.deepStrictEqual(calls, [{ userId: 2, cartUuid: CART_A, stores: STORES, query: `cart:~${CART_A}` }])
  },

  'Find similar takes the finished background result without searching again': async () => {
    const { warm, take, calls, finishAll } = setup({ outcomes: [{ tracks: ['t1'] }] })
    warm(2, CART_A, { stores: STORES })
    await finishAll()
    const result = await take(2, CART_A, { stores: ['bandcamp', 'beatport'] })
    assert.deepStrictEqual(result, { tracks: ['t1'] })
    assert.strictEqual(calls.length, 1)
  },

  'Find similar waits for a background search still running': async () => {
    const { warm, take, calls, finishAll } = setup({ outcomes: [{ tracks: ['t1'] }] })
    warm(2, CART_A, { stores: STORES })
    const taken = take(2, CART_A, { stores: STORES })
    assert.ok(taken)
    await finishAll()
    assert.deepStrictEqual(await taken, { tracks: ['t1'] })
    assert.strictEqual(calls.length, 1)
  },

  'Find similar searches again when the cart changed since the background search started': async () => {
    const { warm, take, calls, finishAll, changeCart } = setup({ outcomes: [{ tracks: ['t1'] }, { tracks: ['t2'] }] })
    warm(2, CART_A, { stores: STORES })
    await finishAll()
    changeCart()
    const taken = take(2, CART_A, { stores: STORES })
    await flush()
    await finishAll()
    assert.deepStrictEqual(await taken, { tracks: ['t2'] })
    assert.strictEqual(calls.length, 2)
  },

  'a background result is used once': async () => {
    const { warm, take, finishAll } = setup()
    warm(2, CART_A, { stores: STORES })
    await finishAll()
    assert.ok(take(2, CART_A, { stores: STORES }))
    assert.strictEqual(take(2, CART_A, { stores: STORES }), undefined)
  },

  'an old background result is not used': async () => {
    const { warm, take, finishAll, advance } = setup()
    warm(2, CART_A, { stores: STORES })
    await finishAll()
    advance(6000)
    assert.strictEqual(take(2, CART_A, { stores: STORES }), undefined)
  },

  'a background result is only for its own user, cart and stores': async () => {
    const { warm, take, finishAll } = setup()
    warm(2, CART_A, { stores: STORES })
    await finishAll()
    assert.strictEqual(take(3, CART_A, { stores: STORES }), undefined)
    assert.strictEqual(take(2, CART_B, { stores: STORES }), undefined)
    assert.strictEqual(take(2, CART_A, { stores: ['beatport'] }), undefined)
    assert.ok(take(2, CART_A, { stores: STORES }))
  },

  'Find similar searches again when the background search failed while it waited': async () => {
    const { warm, take, calls, finishAll } = setup({ outcomes: [new Error('statement timeout'), { tracks: ['t2'] }] })
    warm(2, CART_A, { stores: STORES })
    const taken = take(2, CART_A, { stores: STORES })
    await finishAll()
    await flush()
    await finishAll()
    assert.deepStrictEqual(await taken, { tracks: ['t2'] })
    assert.strictEqual(calls.length, 2)
  },

  'searches a cart at most once per interval': async () => {
    const { warm, calls, finishAll, advance } = setup()
    warm(2, CART_A)
    await finishAll()
    advance(500)
    warm(2, CART_A)
    await flush()
    assert.strictEqual(calls.length, 1)
    advance(600)
    warm(2, CART_A)
    await finishAll()
    assert.strictEqual(calls.length, 2)
  },

  'runs one background search per user at a time': async () => {
    const { warm, calls, finishAll } = setup()
    warm(2, CART_A)
    warm(2, CART_B)
    await flush()
    assert.strictEqual(calls.length, 1)
    warm(3, CART_B)
    await flush()
    assert.strictEqual(calls.length, 2)
    await finishAll()
    warm(2, CART_B)
    await flush()
    assert.strictEqual(calls.length, 3)
    await finishAll()
  },

  'does not search without a signed-in user': async () => {
    const { warm, calls } = setup()
    await warm(undefined, CART_A)
    assert.strictEqual(calls.length, 0)
  },

  'logs a failed background search without throwing': async () => {
    const { warm, errors, finishAll } = setup({ outcomes: [new Error('statement timeout')] })
    const done = warm(2, CART_A)
    await finishAll()
    await done
    assert.strictEqual(errors.length, 1)
  },

  'stays quiet for a cart that is not the user’s': async () => {
    const { warm, take, errors, finishAll } = setup({ outcomes: [new NotFound('Cart not found')] })
    const done = warm(2, CART_A)
    await finishAll()
    await done
    assert.strictEqual(errors.length, 0)
    assert.strictEqual(take(2, CART_A), undefined)
  },
})
