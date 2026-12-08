// `browser` is a runtime dependency, but the unit tests stub it on
// `globalThis` before requiring this module. In webpack-built code the
// shim resolves to `webextension-polyfill` via the `../browser` module.
type Browser = typeof import('webextension-polyfill')

const getBrowser = (): Browser => {
  if (typeof browser !== 'undefined') return browser
  if (typeof global !== 'undefined' && (global as { browser?: Browser }).browser) {
    return (global as { browser?: Browser }).browser as Browser
  }
  // Lazy require so test stubs win even when this module is required first.
  const loaded: typeof import('../browser') = require('../browser')
  return loaded.default || (loaded as unknown as Browser)
}

export type CartPushStore = 'beatport' | 'bandcamp'

export interface CartPushTrackMeta {
  trackId: number | string
  artist: string
  title: string
  fomoplayerUrl: string
}

export interface BeatportQueueItem extends CartPushTrackMeta {
  itemId: number
}

export interface BandcampQueueItem extends CartPushTrackMeta {
  url: string
}

export type CartPushFailedItem<T> = T & { status?: number; error?: string }

export interface CartPushResults<T = BeatportQueueItem | BandcampQueueItem> {
  added: T[]
  alreadyInCart: T[] | undefined
  notOnStore: CartPushTrackMeta[]
  failed: CartPushFailedItem<T>[]
}

export interface BeatportResults extends CartPushResults<BeatportQueueItem> {
  alreadyInCart: BeatportQueueItem[]
}

interface CartPushRunBase {
  runId: string
  fomoplayerCartId: number | string
  fomoplayerCartName: string
  status: RunStatusValue
  startedAt: string
  completedAt: string | null
  error?: string
}

export interface BeatportRun extends CartPushRunBase {
  store: 'beatport'
  beatportCartId?: number | string
  beatportCartName?: string
  queue: BeatportQueueItem[]
  processed: number
  results: BeatportResults
}

export interface BandcampRun extends CartPushRunBase {
  store: 'bandcamp'
  queue: BandcampQueueItem[]
  batches: BandcampQueueItem[][]
  batchSize: number | null
  batchIndex: number
  batchCount: number
  results: CartPushResults<BandcampQueueItem>
}

export type CartPushRun = BeatportRun | BandcampRun

export interface CartPushConflict {
  ok: false
  error: string
  conflictingStore?: CartPushStore
}

export const CART_PUSH_RUN_KEY = 'cartPushRun'
export const BANDCAMP_BATCH_SIZE_KEY = 'bandcampCartPushBatchSize'

export const RunStatus = Object.freeze({
  RUNNING: 'running',
  AWAITING_NEXT_BATCH: 'awaiting-next-batch',
  COMPLETED: 'completed',
  FAILED: 'failed',
} as const)

export type RunStatusValue = (typeof RunStatus)[keyof typeof RunStatus]

export const Bucket = Object.freeze({
  ADDED: 'added',
  ALREADY_IN_CART: 'alreadyInCart',
  NOT_ON_STORE: 'notOnStore',
  FAILED: 'failed',
} as const)

const TERMINAL_STATUSES = new Set<string>([RunStatus.COMPLETED, RunStatus.FAILED])

export const isTerminal = (status: string) => TERMINAL_STATUSES.has(status)

export const readRun = async (): Promise<CartPushRun | null> => {
  const stored = await getBrowser().storage.local.get(CART_PUSH_RUN_KEY)
  return ((stored?.[CART_PUSH_RUN_KEY] as CartPushRun | undefined) || null)
}

export const writeRun = async (partial: Partial<CartPushRun>) => {
  const existing: Partial<CartPushRun> = (await readRun()) || {}
  const next = { ...existing, ...partial }
  await getBrowser().storage.local.set({ [CART_PUSH_RUN_KEY]: next })
  return next
}

export const replaceRun = async <T extends CartPushRun>(run: T): Promise<T> => {
  await getBrowser().storage.local.set({ [CART_PUSH_RUN_KEY]: run })
  return run
}

export const clearRun = async () => {
  await getBrowser().storage.local.remove(CART_PUSH_RUN_KEY)
}

// Run-lock — invokes `fn` only when no non-terminal run exists. Returns
// `{ ok: false, error }` when a run is already in flight so the worker
// can surface the conflict.
export async function withRunLock<T>(fn: () => Promise<T>): Promise<T | CartPushConflict> {
  const existing = await readRun()
  if (existing && !isTerminal(existing.status)) {
    return {
      ok: false,
      error: `A ${existing.store} push is in progress — wait or dismiss it before starting another`,
      conflictingStore: existing.store,
    }
  }
  return fn()
}

export const readBandcampBatchSize = async (): Promise<number | null> => {
  const stored = await getBrowser().storage.local.get(BANDCAMP_BATCH_SIZE_KEY)
  const value = stored?.[BANDCAMP_BATCH_SIZE_KEY]
  if (value === null) return null
  if (value === undefined) return 10
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : 10
}

export const writeBandcampBatchSize = async (value: number | null) => {
  await getBrowser().storage.local.set({ [BANDCAMP_BATCH_SIZE_KEY]: value })
}

export function emptyResults(store: 'beatport'): BeatportResults
export function emptyResults(store: 'bandcamp'): CartPushResults<BandcampQueueItem>
export function emptyResults(store: CartPushStore): BeatportResults | CartPushResults<BandcampQueueItem>
export function emptyResults(store: CartPushStore): CartPushResults {
  return {
    added: [],
    alreadyInCart: store === 'beatport' ? [] : undefined,
    notOnStore: [],
    failed: [],
  }
}

export const newRunId = () =>
  `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
