// Bandcamp cart-push: open one background tab per Fomo Player track,
// resolved to the Bandcamp track-page URL. There is no Bandcamp add-to-cart
// API the extension can drive; the user finishes the add in each opened tab.
//
// Batching: at run start we read `bandcampCartPushBatchSize` from storage.
//   - `null` (blank in Options): one batch containing everything.
//   - integer N > 0: ceil(queueLength / N) batches; the user advances with
//     `Open next batch` in the popup, which dispatches
//     `cart-push:open-next-batch` → `openNextBandcampBatch()`.

import { resolveCartTracks } from './resolve'
import type { ResolveDeps } from './resolve'
import {
  RunStatus,
  withRunLock,
  readRun,
  replaceRun,
  readBandcampBatchSize,
  newRunId,
  emptyResults,
} from './state'
import type { BandcampQueueItem, BandcampRun } from './state'

type Browser = typeof import('webextension-polyfill')

export interface BandcampDeps extends Partial<ResolveDeps> {
  browser?: { tabs: Pick<Browser['tabs'], 'create'> }
}

const getBrowser = (): Browser => {
  if (typeof browser !== 'undefined') return browser
  if (typeof global !== 'undefined' && (global as { browser?: Browser }).browser) {
    return (global as { browser?: Browser }).browser as Browser
  }
  const loaded: typeof import('../browser') = require('../browser')
  return loaded.default || (loaded as unknown as Browser)
}

// Partition `queue` into batches of size `batchSize` (or one batch of
// everything when batchSize is null). Exported for testability.
export function partitionIntoBatches<T>(queue: T[], batchSize: number | null | undefined): T[][] {
  if (queue.length === 0) return []
  if (batchSize === null || batchSize === undefined) return [queue.slice()]
  const out: T[][] = []
  for (let i = 0; i < queue.length; i += batchSize) {
    out.push(queue.slice(i, i + batchSize))
  }
  return out
}

const openTabsForBatch = async (batch: BandcampQueueItem[], deps: BandcampDeps = {}) => {
  const tabsApi = (deps.browser && deps.browser.tabs) || getBrowser().tabs
  const opened: BandcampQueueItem[] = []
  for (const track of batch) {
    try {
      await tabsApi.create({ url: track.url, active: false })
      opened.push(track)
    } catch (e) {
      console.warn('[cart-push:bandcamp] tabs.create failed for', track.url, e)
    }
  }
  return opened
}

export const startBandcampRun = async (
  { fomoplayerCartId }: { fomoplayerCartId: number | string },
  deps: BandcampDeps = {},
) => {
  return withRunLock(async () => {
    const resolved = await resolveCartTracks({ store: 'bandcamp', fomoplayerCartId }, deps as ResolveDeps)
    const batchSize = await readBandcampBatchSize()
    const batches = partitionIntoBatches(resolved.queue, batchSize)
    const results = emptyResults('bandcamp')
    for (const m of resolved.notOnStore) results.notOnStore.push(m)

    const now = new Date().toISOString()
    const batchCount = batches.length

    if (batchCount === 0) {
      // Queue resolved empty (only notOnStore entries).
      const run: BandcampRun = {
        runId: newRunId(),
        store: 'bandcamp',
        fomoplayerCartId,
        fomoplayerCartName: resolved.cartName || '',
        status: RunStatus.COMPLETED,
        startedAt: now,
        completedAt: now,
        queue: [],
        batches: [],
        batchSize,
        batchIndex: 0,
        batchCount: 0,
        results,
      }
      await replaceRun(run)
      return { ok: true, run }
    }

    const initial: BandcampRun = {
      runId: newRunId(),
      store: 'bandcamp',
      fomoplayerCartId,
      fomoplayerCartName: resolved.cartName || '',
      status: RunStatus.RUNNING,
      startedAt: now,
      completedAt: null,
      queue: resolved.queue,
      batches,
      batchSize,
      batchIndex: 0,
      batchCount,
      results,
    }
    await replaceRun(initial)

    const opened = await openTabsForBatch(batches[0], deps)
    const nextResults = { ...initial.results, added: [...initial.results.added, ...opened] }
    const isLastBatch = batchCount === 1
    const after = {
      ...initial,
      results: nextResults,
      status: isLastBatch ? RunStatus.COMPLETED : RunStatus.AWAITING_NEXT_BATCH,
      completedAt: isLastBatch ? new Date().toISOString() : null,
    }
    await replaceRun(after)
    return { ok: true }
  })
}

export const openNextBandcampBatch = async (deps: BandcampDeps = {}) => {
  const run = await readRun()
  if (!run) return { ok: false, error: 'No active run' }
  if (run.store !== 'bandcamp') return { ok: false, error: 'Active run is not Bandcamp' }
  if (run.status !== RunStatus.AWAITING_NEXT_BATCH) {
    return { ok: false, error: `Run is not awaiting next batch (status=${run.status})` }
  }
  const nextIndex = run.batchIndex + 1
  if (nextIndex >= run.batchCount) {
    // Defensive: shouldn't happen — last batch should already have flipped
    // to `completed`. Treat as a no-op idempotent terminator.
    const finished = { ...run, status: RunStatus.COMPLETED, completedAt: new Date().toISOString() }
    await replaceRun(finished)
    return { ok: true }
  }
  const batch = run.batches[nextIndex]
  const opened = await openTabsForBatch(batch, deps)
  const isLast = nextIndex + 1 === run.batchCount
  const nextResults = { ...run.results, added: [...run.results.added, ...opened] }
  const after = {
    ...run,
    batchIndex: nextIndex,
    results: nextResults,
    status: isLast ? RunStatus.COMPLETED : RunStatus.AWAITING_NEXT_BATCH,
    completedAt: isLast ? new Date().toISOString() : null,
  }
  await replaceRun(after)
  return { ok: true }
}
