import assert from 'assert'
import { cartResponse } from '../lib/cart-response'
import { test } from 'cascade-test'
import {
  installBrowserStub,
  clearBrowserStub,
  fetchMock,
  reloadCartPushModules,
  statusRecorder,
  readRunOf,
} from '../lib/cart-push-stubs'
import type { FetchMockHandler } from '../lib/cart-push-stubs'
import type { BeatportRun } from '../../src/js/cart-push/state'

// Each test installs a fresh browser stub + re-requires the cart-push
// modules so they pick up the new `global.browser`. We can't rely on
// suite-level setup because cascade-test's setup runs once per suite,
// not once per test, and our tests need pristine `cartPushRun` storage.
const freshModules = () => {
  installBrowserStub()
  reloadCartPushModules()
  const state: typeof import('../../src/js/cart-push/state') = require('../../src/js/cart-push/state')
  const beatport: typeof import('../../src/js/cart-push/beatport') = require('../../src/js/cart-push/beatport')
  beatport.__resetLoopGuardForTests()
  return { state, beatport }
}

const cleanup = () => {
  clearBrowserStub()
  reloadCartPushModules()
}

const sessionHandler = (token = 'tk-1') => ({
  match: (url: string) => url === 'https://www.beatport.com/api/auth/session',
  respond: () => ({ body: token === null ? {} : { token: { accessToken: token } } }),
})

const sessionFailHandler = () => ({
  match: (url: string) => url === 'https://www.beatport.com/api/auth/session',
  respond: () => ({ ok: false, status: 401, body: 'unauthorized', contentType: 'text/plain' }),
})

const listCartsHandler = (carts: unknown[]) => ({
  match: (url: string, init: RequestInit) => url === 'https://api.beatport.com/v4/my/carts/' && (!init.method || init.method === 'GET'),
  respond: () => ({ body: carts }),
})

const createCartHandler = (createdCart: unknown) => ({
  match: (url: string, init: RequestInit) => url === 'https://api.beatport.com/v4/my/carts/' && init.method === 'POST',
  respond: () => ({ body: createdCart }),
})

const createCartFailHandler = (status = 500) => ({
  match: (url: string, init: RequestInit) => url === 'https://api.beatport.com/v4/my/carts/' && init.method === 'POST',
  respond: () => ({ ok: false, status, body: 'denied', contentType: 'text/plain' }),
})

const cartItemsHandler = (cartId: number, items: number[]) => ({
  match: (url: string) => url === `https://api.beatport.com/v4/my/carts/${cartId}/?items=true`,
  respond: () => ({ body: { items: items.map((item_id: number) => ({ item_id })) } }),
})

const postItemHandler = (cartId: number, behavior: (itemId: number) => ReturnType<FetchMockHandler['respond']>) => ({
  match: (url: string, init: RequestInit) => url === `https://api.beatport.com/v4/my/carts/${cartId}/items/` && init.method === 'POST',
  respond: (url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string)
    return behavior(body.item_id)
  },
})

const makeDeps = (
  fetchFn: typeof fetch,
  cart: Parameters<typeof cartResponse>[0],
  status?: ReturnType<typeof statusRecorder>,
) => ({
  fetch: fetchFn,
  apiFetch: async () => cartResponse(cart),
  getAppUrl: async () => 'https://fomoplayer.test',
  ...(status ? status.deps : {}),
})

test({
  'Beatport cart-push flow': {
    '(a) cart not found → creates FOMO: <name> cart': async () => {
      const { state, beatport } = freshModules()
      try {
        const cart = {
          name: 'set-1',
          tracks: [
            { id: 10, title: 'A', artists: [{ name: 'Alice' }], stores: [{ code: 'beatport', trackId: '100' }] },
          ],
        }
        const created = { id: 42, name: 'FOMO: set-1' }
        const fetch = fetchMock([
          sessionHandler(),
          listCartsHandler([]),
          createCartHandler(created),
          cartItemsHandler(42, []),
          postItemHandler(42, () => ({ body: {} })),
        ])
        await beatport.startBeatportRun({ fomoplayerCartId: 7 }, makeDeps(fetch, cart))
        const run = await readRunOf(state, 'beatport')
        assert.strictEqual(run.status, state.RunStatus.COMPLETED)
        assert.strictEqual(run.beatportCartId, 42)
        assert.strictEqual(run.results.added.length, 1)
        const createCalls = fetch.calls.filter((c) => c.init?.method === 'POST' && c.url.endsWith('/my/carts/'))
        assert.strictEqual(createCalls.length, 1)
      } finally {
        cleanup()
      }
    },

    '(b) cart found → reuses existing cart, no create call': async () => {
      const { state, beatport } = freshModules()
      try {
        const cart = {
          name: 'set-2',
          tracks: [{ id: 11, title: 'B', artists: [{ name: 'B' }], stores: [{ code: 'beatport', trackId: '200' }] }],
        }
        const existing = { id: 99, name: 'FOMO: set-2' }
        const fetch = fetchMock([
          sessionHandler(),
          listCartsHandler([existing]),
          cartItemsHandler(99, []),
          postItemHandler(99, () => ({ body: {} })),
        ])
        await beatport.startBeatportRun({ fomoplayerCartId: 7 }, makeDeps(fetch, cart))
        const run = await readRunOf(state, 'beatport')
        assert.strictEqual(run.beatportCartId, 99)
        const createCalls = fetch.calls.filter((c) => c.init?.method === 'POST' && c.url.endsWith('/my/carts/'))
        assert.strictEqual(createCalls.length, 0)
      } finally {
        cleanup()
      }
    },

    '(c) tracks bucket-classified: added / alreadyInCart / notOnStore / failed': async () => {
      const { state, beatport } = freshModules()
      try {
        const cart = {
          name: 'set-3',
          tracks: [
            { id: 1, title: 'will-add', artists: [{ name: 'A' }], stores: [{ code: 'beatport', trackId: '300' }] },
            { id: 2, title: 'in-cart', artists: [{ name: 'A' }], stores: [{ code: 'beatport', trackId: '400' }] },
            {
              id: 3,
              title: 'no-bp',
              artists: [{ name: 'A' }],
              stores: [{ code: 'bandcamp', url: 'https://x.bc/track/y' }],
            },
            { id: 4, title: 'fails', artists: [{ name: 'A' }], stores: [{ code: 'beatport', trackId: '500' }] },
          ],
        }
        const fetch = fetchMock([
          sessionHandler(),
          listCartsHandler([{ id: 7, name: 'FOMO: set-3' }]),
          cartItemsHandler(7, [400]),
          postItemHandler(7, (itemId) =>
            itemId === 500 ? { ok: false, status: 403, body: 'denied', contentType: 'text/plain' } : { body: {} },
          ),
        ])
        await beatport.startBeatportRun({ fomoplayerCartId: 9 }, makeDeps(fetch, cart))
        const run = await readRunOf(state, 'beatport')
        assert.strictEqual(run.results.added.length, 1)
        assert.strictEqual(run.results.added[0].itemId, 300)
        assert.strictEqual(run.results.alreadyInCart.length, 1)
        assert.strictEqual(run.results.alreadyInCart[0].itemId, 400)
        assert.strictEqual(run.results.notOnStore.length, 1)
        assert.strictEqual(run.results.notOnStore[0].trackId, 3)
        assert.strictEqual(run.results.failed.length, 1)
        assert.strictEqual(run.results.failed[0].status, 403)
        assert.strictEqual(run.status, state.RunStatus.COMPLETED)
      } finally {
        cleanup()
      }
    },

    '(d) resumeBeatportRun picks up at the right index from half-processed storage': async () => {
      const { state, beatport } = freshModules()
      try {
        const partial: BeatportRun = {
          runId: 'r1',
          store: 'beatport',
          fomoplayerCartId: 1,
          fomoplayerCartName: 'half',
          beatportCartId: 50,
          beatportCartName: 'FOMO: half',
          status: state.RunStatus.RUNNING,
          startedAt: new Date().toISOString(),
          completedAt: null,
          queue: [
            { trackId: 1, itemId: 1001, artist: 'A', title: 'T1', fomoplayerUrl: '' },
            { trackId: 2, itemId: 1002, artist: 'A', title: 'T2', fomoplayerUrl: '' },
            { trackId: 3, itemId: 1003, artist: 'A', title: 'T3', fomoplayerUrl: '' },
          ],
          processed: 2,
          results: {
            added: [
              { trackId: 1, itemId: 1001, artist: 'A', title: 'T1', fomoplayerUrl: '' },
              { trackId: 2, itemId: 1002, artist: 'A', title: 'T2', fomoplayerUrl: '' },
            ],
            alreadyInCart: [],
            notOnStore: [],
            failed: [],
          },
        }
        await state.replaceRun(partial)
        const fetch = fetchMock([sessionHandler(), postItemHandler(50, () => ({ body: {} }))])
        await beatport.resumeBeatportRun({ fetch })
        const run = await readRunOf(state, 'beatport')
        assert.strictEqual(run.processed, 3)
        assert.strictEqual(run.status, state.RunStatus.COMPLETED)
        const posts = fetch.calls.filter((c) => c.init?.method === 'POST')
        assert.strictEqual(posts.length, 1)
        assert.strictEqual(JSON.parse(posts[0].init.body as string).item_id, 1003)
      } finally {
        cleanup()
      }
    },

    '(e) create-cart non-2xx terminates with the documented message': async () => {
      const { state, beatport } = freshModules()
      try {
        const cart = {
          name: 'no-go',
          tracks: [{ id: 10, title: 'A', artists: [{ name: 'A' }], stores: [{ code: 'beatport', trackId: '1' }] }],
        }
        const fetch = fetchMock([sessionHandler(), listCartsHandler([]), createCartFailHandler(500)])
        await beatport.startBeatportRun({ fomoplayerCartId: 7 }, makeDeps(fetch, cart))
        const run = await readRunOf(state, 'beatport')
        assert.strictEqual(run.status, state.RunStatus.FAILED)
        assert.match(run.error as string, /Could not create FOMO cart on Beatport/)
        assert.match(run.error as string, /FOMO: no-go/)
      } finally {
        cleanup()
      }
    },

    '(f) auth-session non-2xx terminates with "Not logged in to Beatport"': async () => {
      const { state, beatport } = freshModules()
      try {
        const cart = { name: 'x', tracks: [] }
        const fetch = fetchMock([sessionFailHandler()])
        await beatport.startBeatportRun({ fomoplayerCartId: 7 }, makeDeps(fetch, cart))
        const run = await readRunOf(state, 'beatport')
        assert.strictEqual(run.status, state.RunStatus.FAILED)
        assert.strictEqual(run.error, 'Not logged in to Beatport')
        assert.strictEqual(fetch.calls.length, 1)
      } finally {
        cleanup()
      }
    },
  },

  'Beatport cart-push progress reporting': {
    'reports cart name and running counts, then clears': async () => {
      const { state, beatport } = freshModules()
      try {
        const cart = {
          name: 'set-1',
          tracks: [
            { id: 10, title: 'A', artists: [{ name: 'Alice' }], stores: [{ code: 'beatport', trackId: '100' }] },
            { id: 11, title: 'B', artists: [{ name: 'Bob' }], stores: [{ code: 'beatport', trackId: '200' }] },
          ],
        }
        const status = statusRecorder()
        const fetch = fetchMock([
          sessionHandler(),
          listCartsHandler([{ id: 42, name: 'FOMO: set-1' }]),
          cartItemsHandler(42, []),
          postItemHandler(42, () => ({ body: {} })),
        ])
        await beatport.startBeatportRun({ fomoplayerCartId: 7 }, makeDeps(fetch, cart, status))

        const run = await readRunOf(state, 'beatport')
        assert.strictEqual(run.status, state.RunStatus.COMPLETED)

        const labels = status.labels()
        // Every label names the Beatport cart being filled — this is the
        // information the in-panel `Pushing "..." — X / Y` line used to carry
        // before progress moved to the global Status panel.
        assert.ok(labels.length >= 1)
        for (const label of labels) {
          assert.match(label, /FOMO: set-1/)
        }
        assert.strictEqual(labels[0], 'Pushing "FOMO: set-1" \u2014 0 / 2')
        assert.strictEqual(labels[labels.length - 1], 'Pushing "FOMO: set-1" \u2014 2 / 2')
        assert.deepStrictEqual(status.percents(), [0, 50, 100])
        assert.strictEqual(status.last().type, 'clear', 'Status panel must be cleared on completion')
      } finally {
        cleanup()
      }
    },

    'clears the status when the run fails on a missing session': async () => {
      const { state, beatport } = freshModules()
      try {
        const cart = { name: 'x', tracks: [] }
        const status = statusRecorder()
        const fetch = fetchMock([sessionFailHandler()])
        await beatport.startBeatportRun({ fomoplayerCartId: 7 }, makeDeps(fetch, cart, status))
        const run = await readRunOf(state, 'beatport')
        assert.strictEqual(run.status, state.RunStatus.FAILED)
        assert.ok(status.cleared(), 'a failed run must not leave the Status panel running')
      } finally {
        cleanup()
      }
    },

    'clears the status when cart creation fails': async () => {
      const { state, beatport } = freshModules()
      try {
        const cart = {
          name: 'no-go',
          tracks: [
            { id: 10, title: 'A', artists: [{ name: 'Alice' }], stores: [{ code: 'beatport', trackId: '100' }] },
          ],
        }
        const status = statusRecorder()
        const fetch = fetchMock([sessionHandler(), listCartsHandler([]), createCartFailHandler(500)])
        await beatport.startBeatportRun({ fomoplayerCartId: 7 }, makeDeps(fetch, cart, status))
        const run = await readRunOf(state, 'beatport')
        assert.strictEqual(run.status, state.RunStatus.FAILED)
        assert.ok(status.cleared(), 'a failed run must not leave the Status panel running')
      } finally {
        cleanup()
      }
    },

    'clears the status when every track is already in the cart': async () => {
      const { state, beatport } = freshModules()
      try {
        const cart = {
          name: 'set-1',
          tracks: [
            { id: 10, title: 'A', artists: [{ name: 'Alice' }], stores: [{ code: 'beatport', trackId: '100' }] },
          ],
        }
        const status = statusRecorder()
        const fetch = fetchMock([
          sessionHandler(),
          listCartsHandler([{ id: 42, name: 'FOMO: set-1' }]),
          cartItemsHandler(42, [100]),
        ])
        await beatport.startBeatportRun({ fomoplayerCartId: 7 }, makeDeps(fetch, cart, status))
        const run = await readRunOf(state, 'beatport')
        assert.strictEqual(run.status, state.RunStatus.COMPLETED)
        assert.strictEqual(run.results.alreadyInCart.length, 1)
        assert.ok(status.cleared(), 'an empty queue must still clear the Status panel')
      } finally {
        cleanup()
      }
    },

    'clears the status when the session dies mid-loop': async () => {
      const { state, beatport } = freshModules()
      try {
        const cart = {
          name: 'set-1',
          tracks: [
            { id: 10, title: 'A', artists: [{ name: 'Alice' }], stores: [{ code: 'beatport', trackId: '100' }] },
            { id: 11, title: 'B', artists: [{ name: 'Bob' }], stores: [{ code: 'beatport', trackId: '200' }] },
          ],
        }
        const status = statusRecorder()
        // First session lookup succeeds (run starts); later ones fail, so the
        // loop hits its auth-failure branch part-way through the queue.
        let sessionCalls = 0
        const fetch = fetchMock([
          {
            match: (url: string) => url === 'https://www.beatport.com/api/auth/session',
            respond: () => {
              sessionCalls += 1
              return sessionCalls <= 2
                ? { body: { token: { accessToken: 'tk-1' } } }
                : { ok: false, status: 401, body: 'unauthorized', contentType: 'text/plain' }
            },
          },
          listCartsHandler([{ id: 42, name: 'FOMO: set-1' }]),
          cartItemsHandler(42, []),
          postItemHandler(42, () => ({ body: {} })),
        ])
        await beatport.startBeatportRun({ fomoplayerCartId: 7 }, makeDeps(fetch, cart, status))
        const run = await readRunOf(state, 'beatport')
        assert.strictEqual(run.status, state.RunStatus.FAILED)
        assert.strictEqual(run.error, 'Not logged in to Beatport')
        assert.ok(status.cleared(), 'a mid-loop auth failure must clear the Status panel')
      } finally {
        cleanup()
      }
    },
  },
})
