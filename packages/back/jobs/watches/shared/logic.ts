import { updatePlaylistTracks, updateLabelTracks, updateArtistTracks } from '../../../routes/shared/tracks'
import { getArtistFollowDetails, getLabelFollowDetails, getPlaylistFollowDetails, insertSource, updateSourceDetails } from './db'
import { setArtistFetchFailed, setLabelFetchFailed, setPlaylistFetchFailed } from '../../../routes/shared/db/watch'
import shared = require('fomoplayer_shared')
const logger = shared.logger(__filename)

// A failed entity fetch is either an error pair `[message, cause]` or whatever the store logic reports.
type EntityError = unknown

interface RateLimit {
  isRateLimit?: boolean
  requestCount?: number
  retryAfter?: string | number | Date
}

interface FetchMetrics {
  skipped?: number
  totalReleases?: number
}

interface EntityFetchArgs<Entity> {
  kind: { singular: string; plural: string }
  storeUrl: string
  jobDetails: unknown
  entities: Entity[]
  describe: (details: Entity) => string
  update: (storeUrl: string, details: Entity, sourceId: number, metrics: FetchMetrics) => PromiseLike<EntityError[]>
  recordFailure: (details: Entity) => PromiseLike<unknown>
  recordMetrics: boolean
}

interface EntityFetchDeps {
  insertSource: (details: unknown) => Promise<number>
  updateSourceDetails: (sourceId: number, patch: Record<string, unknown>) => PromiseLike<unknown>
}

interface EntityFetchResult {
  errors: EntityError[]
  processed: number
  total: number
  rateLimited: { retryAfter: string | number | Date | null; requestCount: number | null } | null
  stoppedAfterFailures: boolean
}

type FetchOptions = Record<string, unknown>

const isRateLimitError = (error: EntityError): error is [unknown, RateLimit] => {
  return Boolean(
    Array.isArray(error) && error[1] && (error[1].isRateLimit === true || error[1].requestCount !== undefined),
  )
}

// After this many entities fail in a row, the failure is more likely the
// store or the network than the entities, so the rest of the batch would fail
// too; the run stops and the next scheduled run tries again.
const CONSECUTIVE_FAILURE_LIMIT = 3

const defaultDeps: EntityFetchDeps = { insertSource, updateSourceDetails }

// Runs one store's batch of followed entities (artists, labels or playlists).
//
// - A rate limit stops the run: every further request would be rejected too.
//   The store logs it once when it starts; this adds one line saying where the
//   run stopped and returns it as `rateLimited` rather than as an error.
// - Any other failure belongs to that entity: it is recorded, the entity's
//   next attempt is postponed (recordFailure), and the run continues.
// - CONSECUTIVE_FAILURE_LIMIT failures in a row stop the run.
const runEntityFetches = async <Entity>(
  { kind, storeUrl, jobDetails, entities, describe, update, recordFailure, recordMetrics }: EntityFetchArgs<Entity>,
  deps: EntityFetchDeps = defaultDeps,
): Promise<EntityFetchResult> => {
  const errors: EntityError[] = []
  let rateLimited: RateLimit | null = null
  let stoppedAfterFailures = false
  let consecutiveFailures = 0
  let processed = 0

  for (const details of entities) {
    processed++
    let sourceId: number | undefined
    let entityErrors: EntityError[] = []
    try {
      sourceId = await deps.insertSource({
        operation: `${storeUrl}, fetch${kind.plural[0].toUpperCase()}${kind.plural.slice(1)}`,
        jobDetails,
        followDetails: entities,
      })
      logger.info(`Fetching tracks for ${kind.plural} ${processed}/${entities.length}: ${describe(details)}`)

      const metrics: FetchMetrics = {}
      entityErrors = await update(storeUrl, details, sourceId, metrics)
      const rateLimitError = entityErrors.find(isRateLimitError)
      if (rateLimitError) {
        rateLimited = rateLimitError[1]
        entityErrors = entityErrors.filter((error: EntityError) => !isRateLimitError(error))
      }
      await deps.updateSourceDetails(sourceId, {
        ...(recordMetrics ? { skipped: metrics.skipped || 0, totalReleases: metrics.totalReleases || 0 } : {}),
        rateLimited: Boolean(rateLimited),
        ...(rateLimited?.requestCount ? { requestCount: rateLimited.requestCount } : {}),
      })
    } catch (e) {
      const err = e as Error & RateLimit
      if (sourceId) {
        await Promise.resolve(deps.updateSourceDetails(sourceId, { rateLimited: Boolean(err.isRateLimit) })).catch(() => {})
      }
      if (err.isRateLimit) {
        rateLimited = err
      } else {
        const error: [string, unknown] = [`Failed to fetch ${kind.singular} ${describe(details)}: ${err.message || e}`, e]
        logger.error(error[0], { stack: err.stack })
        entityErrors = [error]
      }
    }

    if (entityErrors.length > 0) {
      errors.push(...entityErrors)
      consecutiveFailures++
      await Promise.resolve(recordFailure(details)).catch((e: Error) =>
        logger.error(`Could not postpone ${kind.singular} ${describe(details)} after a failed fetch: ${e.message}`),
      )
    } else if (!rateLimited) {
      consecutiveFailures = 0
    }

    if (rateLimited) {
      const retryAfter = rateLimited.retryAfter ? new Date(rateLimited.retryAfter).toISOString() : 'later'
      logger.warn(
        `Stopping ${kind.singular} fetches at ${processed}/${entities.length} for ${storeUrl}: rate limited, retrying after ${retryAfter}`,
      )
      break
    }
    if (consecutiveFailures >= CONSECUTIVE_FAILURE_LIMIT) {
      stoppedAfterFailures = true
      logger.warn(
        `Stopping ${kind.singular} fetches at ${processed}/${entities.length} for ${storeUrl}: ${consecutiveFailures} failed in a row, the store is likely unavailable`,
      )
      break
    }
  }

  if (errors.length > 0) {
    logger.warn(`${kind.singular[0].toUpperCase()}${kind.singular.slice(1)} fetches for ${storeUrl} finished with ${errors.length} error(s)`)
  }

  return {
    errors,
    processed,
    total: entities.length,
    rateLimited: rateLimited
      ? { retryAfter: rateLimited.retryAfter || null, requestCount: rateLimited.requestCount || null }
      : null,
    stoppedAfterFailures,
  }
}

export const playlistFetchJob = (storeUrl: string, options: FetchOptions = {}) => async (jobDetails: unknown) =>
  runEntityFetches({
    kind: { singular: 'playlist', plural: 'playlists' },
    storeUrl,
    jobDetails,
    entities: await getPlaylistFollowDetails(storeUrl, options),
    describe: (details) => details.playlistStoreId,
    update: (storeUrl, details, sourceId) => updatePlaylistTracks(storeUrl, details, sourceId),
    recordFailure: (details) => setPlaylistFetchFailed(details.playlistId),
    recordMetrics: false,
  })

export const artistFetchJob = (storeUrl: string, options: FetchOptions = {}) => async (jobDetails: unknown) =>
  runEntityFetches({
    kind: { singular: 'artist', plural: 'artists' },
    storeUrl,
    jobDetails,
    entities: await getArtistFollowDetails(storeUrl, options),
    describe: (details) => details.url,
    update: updateArtistTracks,
    recordFailure: (details) => setArtistFetchFailed(details.storeArtistId),
    recordMetrics: true,
  })

export const labelFetchJob = (storeUrl: string, options: FetchOptions = {}) => async (jobDetails: unknown) =>
  runEntityFetches({
    kind: { singular: 'label', plural: 'labels' },
    storeUrl,
    jobDetails,
    entities: await getLabelFollowDetails(storeUrl, options),
    describe: (details) => details.url,
    update: updateLabelTracks,
    recordFailure: (details) => setLabelFetchFailed(details.storeLabelId),
    recordMetrics: true,
  })

// Runs a store's artist, label and playlist fetches in turn. A rate limit in
// one stops the rest too, since they hit the same store. A rate-limited run is
// a planned pause, not a failure: the job succeeds with `rateLimited` in its
// result. It fails only when fetches actually failed.
export const fetchJobs =
  (jobs: Record<string, (job: { name: string; jobId: unknown }) => Promise<EntityFetchResult>>) =>
  async (jobId: unknown) => {
  const errors: EntityError[] = []
  const runs: Record<string, { skipped?: string; processed?: number; total?: number; errors?: number; stoppedAfterFailures?: boolean }> = {}
  let rateLimited: EntityFetchResult['rateLimited'] = null

  for (const [name, fn] of Object.entries(jobs)) {
    if (rateLimited) {
      runs[name] = { skipped: 'rate limited' }
      continue
    }
    const res = await fn({ name, jobId })
    errors.push(...res.errors)
    runs[name] = { processed: res.processed, total: res.total, errors: res.errors.length, stoppedAfterFailures: res.stoppedAfterFailures }
    rateLimited = res.rateLimited
  }

  const skipped = Object.keys(runs).filter((name) => runs[name].skipped)
  if (skipped.length > 0) logger.info(`Skipped ${skipped.join(', ')} fetches: rate limited`)

  const result = { runs, ...(rateLimited ? { rateLimited } : {}), ...(errors.length ? { errors } : {}) }
  return { success: errors.length === 0, result }
}

export { runEntityFetches }
export { CONSECUTIVE_FAILURE_LIMIT }
