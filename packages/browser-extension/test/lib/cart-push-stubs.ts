// Minimal in-memory `browser.storage.local` stub. The cart-push modules
// look up `browser` via `typeof browser !== 'undefined'` and fall back to
// `global.browser`; installing a stub on the global lets the modules pick
// it up without webpack / the `webextension-polyfill` runtime.

import assert from 'assert'
import type { CartPushRun } from '../../src/js/cart-push/state'

export interface BrowserStub {
  storage: {
    local: {
      get: (keys?: string | string[]) => Promise<Record<string, unknown>>
      set: (obj: Record<string, unknown>) => Promise<void>
      remove: (keys: string | string[]) => Promise<void>
    }
  }
  tabs: {
    created: { url?: string; active?: boolean }[]
    create: (props: { url?: string; active?: boolean }) => Promise<{ id: number; url?: string; active?: boolean }>
  }
}

// The stub is installed on `global.browser`, which the cart-push modules read.
// It only implements what they use, so it is typed as its own shape.
export const browserStub = (): BrowserStub => (global as unknown as { browser: BrowserStub }).browser

export const installBrowserStub = () => {
  const store = new Map<string, unknown>()
  const stub: BrowserStub = {
    storage: {
      local: {
        get: async (keys) => {
          const requested = Array.isArray(keys) ? keys : keys === undefined ? null : [keys]
          if (requested === null) {
            const out: Record<string, unknown> = {}
            for (const [k, v] of store.entries()) out[k] = v
            return out
          }
          const out: Record<string, unknown> = {}
          for (const k of requested) {
            if (store.has(k)) out[k] = store.get(k)
          }
          return out
        },
        set: async (obj) => {
          for (const [k, v] of Object.entries(obj)) store.set(k, v)
        },
        remove: async (keys) => {
          const ks = Array.isArray(keys) ? keys : [keys]
          for (const k of ks) store.delete(k)
        },
      },
    },
    tabs: {
      created: [],
      create: async ({ url, active }) => {
        const entry = { url, active }
        stub.tabs.created.push(entry)
        return { id: stub.tabs.created.length, url, active }
      },
    },
  }
  ;(global as unknown as { browser: BrowserStub }).browser = stub
  return { store }
}

export const clearBrowserStub = () => {
  delete (global as { browser?: unknown }).browser
}

export interface FetchMockHandler {
  match: (url: string, init: RequestInit) => boolean
  respond: (
    url: string,
    init: RequestInit,
  ) =>
    | { status?: number; ok?: boolean; contentType?: string; body?: unknown }
    | Promise<{ status?: number; ok?: boolean; contentType?: string; body?: unknown }>
}

export const fetchMock = (handlers: FetchMockHandler[]) => {
  const calls: { url: string; init: RequestInit }[] = []
  const fn = async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init })
    const handler = handlers.find((h: FetchMockHandler) => h.match(url, init))
    if (!handler) {
      throw new Error(`fetchMock: no handler matched ${url}`)
    }
    const r = await handler.respond(url, init)
    const status = r.status || (r.ok === false ? 500 : 200)
    const ok = r.ok !== undefined ? r.ok : status >= 200 && status < 300
    const contentType = r.contentType || 'application/json'
    const bodyText = typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? {})
    return {
      ok,
      status,
      headers: {
        get: (name: string) => (name.toLowerCase() === 'content-type' ? contentType : null),
      },
      text: async () => bodyText,
      json: async () => JSON.parse(bodyText),
    }
  }
  return Object.assign(fn as unknown as typeof fetch, { calls })
}

// Reset the `require` cache for cart-push modules so a freshly-stubbed
// `global.browser` is picked up on next require. Use after
// `installBrowserStub()` and before requiring `cart-push/*` from a test.
export const reloadCartPushModules = () => {
  for (const key of Object.keys(require.cache)) {
    if (key.includes('/cart-push/') || key.endsWith('/browser.ts')) {
      delete require.cache[key]
    }
  }
}

// Records the `setStatus` / `clearStatus` calls the cart-push modules make
// through `deps`. In the extension these are wired to the service worker's
// status writers, which is what the popup's Status panel renders.
export const statusRecorder = () => {
  const calls: ({ type: 'set'; label: string; percent: number } | { type: 'clear' })[] = []
  return {
    calls,
    deps: {
      setStatus: async (label: string, percent: number) => {
        calls.push({ type: 'set', label, percent })
      },
      clearStatus: async () => {
        calls.push({ type: 'clear' })
      },
    },
    labels: () => calls.flatMap((c) => (c.type === 'set' ? [c.label] : [])),
    percents: () => calls.flatMap((c) => (c.type === 'set' ? [c.percent] : [])),
    cleared: () => calls.some((c) => c.type === 'clear'),
    last: () => calls[calls.length - 1],
  }
}

// The stored run, which the test expects to exist and to belong to `store`.
export const readRunOf = async <S extends CartPushRun['store']>(
  state: typeof import('../../src/js/cart-push/state'),
  store: S,
): Promise<Extract<CartPushRun, { store: S }>> => {
  const run = await state.readRun()
  assert.ok(run, 'expected a stored cart-push run')
  assert.strictEqual(run.store, store)
  return run as Extract<CartPushRun, { store: S }>
}
