import crypto = require('crypto')
import { getMinioClient, getBucketName } from '../routes/shared/minio'
import bandcampApi = require('../routes/stores/bandcamp/bandcamp-api')
import { queryStoredStreamUrl, refreshReleaseStreamUrls, findStreamUrl } from '../routes/stores/bandcamp/stream-urls'
import { markPreviewsMissing } from '../routes/admin/db'
import { OBJECT_KEY_PREFIX, MAX_FAILED_ATTEMPTS, queryPreviewsToPrefetch, countStoredPreviewAudio, recordStoredPreviewAudio, recordPreviewAudioFailure, recordPreviewAudioTooLarge, releaseAnalysedPreviewAudio } from '../routes/admin/preview-audio'
import config = require('../config')
import shared = require('fomoplayer_shared')
const logger = shared.logger(__filename)

// Downloads the audio of Bandcamp and Beatport previews that still need an analysis into the storage bucket, so the
// analyser workers (waveform, fingerprint, embedding) read it from there instead of each downloading it from the
// store, which rate-limits them. The stores are kept at a conservative pace, and a store that answers with a rate
// limit is left alone for 10 minutes, doubling up to an hour (the analyser's backoff).
//
// Beatport preview URLs are stored and need no token: they are downloaded one at a time, spaced out.
//
// Bandcamp stream URLs are signed for one track and expire, so they are not stored. Every Bandcamp request (release
// lookups and the stream_redirect downloads alike, all on bandcamp.com) goes through the backend's Bandcamp client,
// which spaces its requests 2 s apart (as the analyser does) and shares its rate-limit pause with playback. Stream
// URLs are stored on each preview (stream-urls.js), by the watch job when it adds the track and by every lookup, which
// stores the URLs of every track of the release, so most tracks are downloaded without looking their release up.
//
// The backend releases the audio once every analysis of the preview is done.

// What the prefetch reads off an error: where the failed request went and why (Node's fetch, the Bandcamp client).
interface PrefetchError extends Error {
  url?: string
  bytes?: number
  isRateLimit?: boolean
  statusCode?: number
  cause?: { code?: string; message?: string; name?: string }
}

interface PreviewToPrefetch {
  preview_id: number
  store_name: string
  store_track_id: string
  url: string
  release_url: string
}

type MinioClient = NonNullable<ReturnType<typeof getMinioClient>>
type Request = (url: string, init?: RequestInit) => Promise<Response>
type PauseStore = ReturnType<typeof createPauses>

const numberFromEnv = (name: string, fallback: number) => {
  const value = Number(process.env[name])
  return Number.isFinite(value) && value >= 0 ? value : fallback
}

const DOWNLOAD_INTERVAL_MS = numberFromEnv('PREVIEW_AUDIO_DOWNLOAD_INTERVAL_MS', 1000)
const MAX_RUN_MS = numberFromEnv('PREVIEW_AUDIO_PREFETCH_MAX_RUN_MS', 8 * 60 * 1000)
const MAX_STORED = numberFromEnv('PREVIEW_AUDIO_PREFETCH_MAX_STORED', 1000)
const BATCH_SIZE = 500
const DOWNLOAD_TIMEOUT_MS = 60 * 1000
// The storage client uploads a file larger than its part size (64 MiB) as a multipart upload, whose completion it
// cannot parse from the Railway bucket, so files are kept below it.
const MULTIPART_THRESHOLD_BYTES = 64 * 1024 * 1024
// 30 MB is about 32 minutes at 128 kbps, Bandcamp's stream quality: longer than tracks, shorter than most DJ mixes.
// Longer recordings are left out of prefetching (they still play).
const MAX_AUDIO_BYTES = Math.min(
  numberFromEnv('PREVIEW_AUDIO_MAX_BYTES', 30 * 1024 * 1024),
  MULTIPART_THRESHOLD_BYTES - 1,
)
const PAUSE_MS = 10 * 60 * 1000
const MAX_PAUSE_MS = 60 * 60 * 1000

class RateLimited extends Error {}
class Gone extends Error {}
class TooLarge extends Error {
  bytes: number

  constructor(bytes: number) {
    super(`Audio too large to prefetch (${bytes} bytes)`)
    this.bytes = bytes
  }
}
class StreamRefused extends Error {}

// Per-store pause after a rate limit. Kept across runs: the scheduler starts a new run every 10 minutes.
const createPauses = () => {
  const stores: Record<string, { until: number; pauseMs: number }> = {}
  const of = (store: string) => (stores[store] ??= { until: 0, pauseMs: PAUSE_MS })
  return {
    isPaused: (store: string, now: number) => of(store).until > now,
    pause: (store: string, now: number) => {
      const state = of(store)
      state.until = now + state.pauseMs
      state.pauseMs = Math.min(state.pauseMs * 2, MAX_PAUSE_MS)
      return state.until
    },
    reset: (store: string) => {
      of(store).pauseMs = PAUSE_MS
    },
  }
}
const pauses = createPauses()

// Resolves when the next download may start: intervalMs after the previous one started.
const createThrottle = (intervalMs: number, { now, sleep }: { now: () => number; sleep: (ms: number) => Promise<unknown> }) => {
  let last = -Infinity
  return async () => {
    const wait = last + intervalMs - now()
    if (wait > 0) await sleep(wait)
    last = now()
  }
}

// Downloads the audio at url and stores it in the bucket, returning its object key and size. request is fetch, or
// the Bandcamp client's throttled fetchStream.
const storeAudio = async ({
  url,
  store,
  client,
  bucketName,
  request,
  maxBytes,
}: {
  url: string
  store: string
  client: MinioClient
  bucketName: string
  request: Request
  maxBytes: number
}) => {
  const res = await request(url, {
    headers: { 'User-Agent': bandcampApi.static.userAgent },
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  })
  if (res.status === 429) throw new RateLimited(`${store} answered 429`)
  // An expired Bandcamp stream URL answers 403 or 410: the caller looks the release up again once.
  if (store === 'Bandcamp' && [403, 410].includes(res.status)) throw new StreamRefused(`HTTP ${res.status}`)
  if (res.status === 403) throw new RateLimited(`${store} answered 403`)
  if ([404, 410].includes(res.status)) throw new Gone(`HTTP ${res.status}`)
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
  if (/text\/html/i.test(res.headers.get('content-type') || ''))
    throw new Error('Answered with a page instead of audio')

  // The file is read whole and uploaded with its size. Without a size the storage client streams it as a multipart
  // upload, and the Railway bucket answers the completing request in a form the client cannot parse ("BUG: failed to
  // parse server response"), so nothing was stored. A preview is a few megabytes at most (a full Bandcamp track), and
  // each store downloads one at a time.
  const length = Number(res.headers.get('content-length'))
  if (length > maxBytes) {
    // Leave the body unread: the announced size is enough.
    await res.body.cancel().catch(() => {})
    throw new TooLarge(length)
  }
  const audio = Buffer.from(await res.arrayBuffer())
  if (audio.length === 0) throw new Error('Empty response')
  if (audio.length > maxBytes) throw new TooLarge(audio.length)

  const objectKey = `${OBJECT_KEY_PREFIX}${crypto.randomUUID()}.mp3`
  await client.putObject(bucketName, objectKey, audio, audio.length, { 'Content-Type': 'audio/mpeg' })
  return { objectKey, fileSize: audio.length }
}

// The host a failed request went to, the underlying cause (Node's fetch reports only "fetch failed" and keeps the
// reason, e.g. ENOTFOUND or ECONNRESET, in error.cause), and whether no connection could be made at all. Those
// failures, and timeouts, are not the preview's fault: an unreachable host or a network outage must not get previews
// marked missing.
const describeFailure = (error: PrefetchError) => {
  let host: string | null = null
  try {
    host = error.url ? new URL(error.url).host : null
  } catch {
    host = null
  }
  // The code when there is one (ENOTFOUND, ECONNRESET), otherwise the message: a bare Error's name says nothing.
  const cause = error.cause?.code || error.cause?.message || error.cause?.name || null
  const connectionFailure =
    (error.name === 'TypeError' && error.message === 'fetch failed') ||
    ['TimeoutError', 'AbortError'].includes(error.name)
  return { host, cause, connectionFailure }
}

interface PrefetchOptions {
  client?: MinioClient | null
  bucketName?: string
  fetch?: Request
  getRelease?: (releaseUrl: string) => ReturnType<typeof refreshReleaseStreamUrls>
  getKnownStreamUrl?: (preview: PreviewToPrefetch) => PromiseLike<string | null | undefined>
  fetchBandcampStream?: typeof bandcampApi.fetchStream
  suspendBandcamp?: (url: string, reason: string) => void
  isBandcampRateLimited?: () => boolean
  storePauses?: PauseStore
  now?: () => number
  sleep?: (ms: number) => Promise<unknown>
  downloadIntervalMs?: number
  maxRunMs?: number
  maxStored?: number
  batchSize?: number
  maxBytes?: number
  isPreviewEnv?: boolean
}

export const prefetchPreviewAudio = async (
  _jobRun: unknown,
  {
    client = getMinioClient(),
    bucketName = getBucketName(),
    fetch = globalThis.fetch,
    // Looks a release up and stores the stream URLs of all its tracks.
    getRelease = (releaseUrl: string) => refreshReleaseStreamUrls(releaseUrl),
    // The stream URL stored on the preview, by the watch job that added it or by an earlier lookup.
    getKnownStreamUrl = (preview: PreviewToPrefetch) => queryStoredStreamUrl(preview.preview_id),
    fetchBandcampStream = bandcampApi.fetchStream,
    suspendBandcamp = bandcampApi.suspendRequests,
    isBandcampRateLimited = bandcampApi.static.isRateLimited,
    storePauses = pauses as PauseStore,
    now = Date.now,
    sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
    downloadIntervalMs = DOWNLOAD_INTERVAL_MS,
    maxRunMs = MAX_RUN_MS,
    maxStored = MAX_STORED,
    batchSize = BATCH_SIZE,
    maxBytes = MAX_AUDIO_BYTES,
    isPreviewEnv = config.isPreviewEnv,
  }: PrefetchOptions = {},
) => {
  // Pull-request previews run no analyser, so their downloads would only add to the stores' rate limits.
  if (isPreviewEnv) return { success: true, result: { skipped: 'Not run in preview environments' } }
  if (!client || !bucketName) return { success: false, result: { error: 'Object storage is not configured' } }

  const started = now()
  const deadline = started + maxRunMs
  const result = {
    released: 0,
    stored: 0,
    missing: 0,
    failed: 0,
    tooLarge: 0,
    lookups: 0,
    rateLimited: [] as string[],
    capReached: false,
  }

  result.released = await releaseAnalysedPreviewAudio({ client, bucketName })

  let room = maxStored - (await countStoredPreviewAudio())
  if (room <= 0) {
    logger.info('Stored preview audio is at its cap, waiting for the analyser to catch up', { maxStored })
    return { success: true, result: { ...result, capReached: true } }
  }

  // The query can return null url/release_url; the old code treated them as strings.
  const previews = (await queryPreviewsToPrefetch(Math.min(batchSize, room), maxBytes)) as PreviewToPrefetch[]

  const markMissing = async (preview: PreviewToPrefetch, reason: string) => {
    logger.info('Marking preview missing', { previewId: preview.preview_id, reason })
    await markPreviewsMissing([preview.preview_id])
    result.missing++
  }

  const recordTooLarge = async (preview: PreviewToPrefetch, error: TooLarge) => {
    logger.info('Preview audio is too large to prefetch', { previewId: preview.preview_id, bytes: error.bytes })
    await recordPreviewAudioTooLarge(preview.preview_id, error.bytes)
    result.tooLarge++
  }

  const recordFailure = async (preview: PreviewToPrefetch, error: PrefetchError) => {
    const { host, cause, connectionFailure } = describeFailure(error)
    const message =
      cause || host ? `${error.message} (${[cause, host && `from ${host}`].filter(Boolean).join(' ')})` : error.message
    const attempts = await recordPreviewAudioFailure(preview.preview_id, message, { countAttempt: !connectionFailure })
    logger.warn('Downloading preview audio failed', {
      previewId: preview.preview_id,
      attempts,
      error: error.message,
      cause,
      host,
      connectionFailure,
    })
    result.failed++
    if (!connectionFailure && attempts >= MAX_FAILED_ATTEMPTS) {
      await markMissing(preview, `${attempts} failed downloads`)
    }
  }

  // Returns false when the store should not be asked for anything more in this run.
  const canContinue = (store: string) => {
    if (room <= 0) {
      result.capReached = true
      return false
    }
    return now() < deadline && !storePauses.isPaused(store, now())
  }

  const stopForRateLimit = (store: string, error: Error) => {
    const until = storePauses.pause(store, now())
    logger.warn(`${store} rate limited the preview audio prefetch, pausing it`, {
      error: error.message,
      until: new Date(until).toISOString(),
    })
    result.rateLimited.push(store)
  }

  const download = async (preview: PreviewToPrefetch, url: string, request: Request) => {
    const { objectKey, fileSize } = await storeAudio({
      url,
      store: preview.store_name,
      client,
      bucketName,
      request,
      maxBytes,
    }).catch((error: PrefetchError) => {
      error.url ??= url
      throw error
    })
    await recordStoredPreviewAudio(preview.preview_id, objectKey, fileSize)
    storePauses.reset(preview.store_name)
    room--
    result.stored++
  }

  const prefetchBeatport = async (beatportPreviews: PreviewToPrefetch[]) => {
    const throttle = createThrottle(downloadIntervalMs, { now, sleep })
    const request: Request = async (url, init) => {
      await throttle()
      return fetch(url, init)
    }
    for (const preview of beatportPreviews) {
      if (!canContinue('Beatport')) return
      try {
        await download(preview, preview.url, request)
      } catch (error) {
        if (error instanceof RateLimited) return stopForRateLimit('Beatport', error)
        if (error instanceof Gone) await markMissing(preview, error.message)
        else if (error instanceof TooLarge) await recordTooLarge(preview, error)
        else await recordFailure(preview, error as PrefetchError)
      }
    }
  }

  const prefetchBandcamp = async (bandcampPreviews: PreviewToPrefetch[]) => {
    const releases = new Map<string, PreviewToPrefetch[]>()
    for (const preview of bandcampPreviews) {
      releases.set(preview.release_url, [...(releases.get(preview.release_url) || []), preview])
    }

    for (const [releaseUrl, releasePreviews] of releases) {
      if (!canContinue('Bandcamp')) return
      // The Bandcamp client pauses itself after a rate limit, for playback too: don't add to it while it is paused.
      if (isBandcampRateLimited()) {
        result.rateLimited.push('Bandcamp')
        return
      }
      let release: Awaited<ReturnType<typeof getRelease>> | null = null
      const lookUp = async () => {
        release = await getRelease(releaseUrl).catch((error: PrefetchError) => {
          error.url ??= releaseUrl
          throw error
        })
        result.lookups++
      }
      // A fresh release has the newest stream URLs; without one, those known from before.
      const known = new Map<number, string | null | undefined>()
      for (const preview of releasePreviews) known.set(preview.preview_id, await getKnownStreamUrl(preview))
      const streamUrlOf = (preview: PreviewToPrefetch) =>
        release ? findStreamUrl(release, preview.store_track_id) : known.get(preview.preview_id)

      if (releasePreviews.some((preview) => !streamUrlOf(preview))) {
        try {
          await lookUp()
        } catch (e) {
          const error = e as PrefetchError
          if (error.isRateLimit) return stopForRateLimit('Bandcamp', error)
          for (const preview of releasePreviews) {
            if ([404, 410].includes(error.statusCode as number)) await markMissing(preview, `release ${error.message}`)
            else await recordFailure(preview, error)
          }
          continue
        }
      }

      for (const preview of releasePreviews) {
        if (!canContinue('Bandcamp')) return
        try {
          let lookedUpAgain = false
          for (;;) {
            const streamUrl = streamUrlOf(preview)
            if (!streamUrl) {
              // A stored URL can have aged out during the run: look the release up before giving up on the track.
              if (!release) {
                await lookUp()
                continue
              }
              await markMissing(preview, 'Bandcamp does not stream the track')
              break
            }
            try {
              // fetchStream takes RequestOptions (string-keyed headers); the job only passes fetch-style init.
              await download(preview, streamUrl, fetchBandcampStream as Request)
              break
            } catch (error) {
              if (!(error instanceof StreamRefused)) throw error
              // Stream URLs expire: look the release up once more before treating the refusal as a rate limit,
              // which pauses all Bandcamp requests, as any other rate limit from bandcamp.com does.
              if (lookedUpAgain) {
                suspendBandcamp(streamUrl, `stream refused twice (${error.message})`)
                throw new RateLimited(`Bandcamp refused the stream (${error.message})`)
              }
              lookedUpAgain = true
              await lookUp()
            }
          }
        } catch (e) {
          const error = e as PrefetchError
          if (error instanceof RateLimited || error.isRateLimit) return stopForRateLimit('Bandcamp', error)
          if (error instanceof TooLarge) await recordTooLarge(preview, error)
          else await recordFailure(preview, error)
        }
      }
    }
  }

  // The stores are separate hosts with their own limits, so they are downloaded from side by side.
  await Promise.all([
    prefetchBeatport(previews.filter(({ store_name }) => store_name === 'Beatport')),
    prefetchBandcamp(previews.filter(({ store_name }) => store_name === 'Bandcamp')),
  ])

  logger.info('Preview audio prefetch run done', { ...result, durationMs: now() - started })
  return { success: true, result }
}

export { createPauses }
