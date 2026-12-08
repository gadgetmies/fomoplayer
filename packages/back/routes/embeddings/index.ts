'use strict'
import { Router, type Request, type Response, type NextFunction } from 'express'
import type { Track, TrackArtist } from 'fomoplayer_shared/types'
import config = require('../../config')
const { frontendURL } = config
import { EMBEDDING_VERSIONS, TYPE_BY_VERSION, EMBEDDING_DIMENSIONS } from '../shared/embedding-versions'
import { queryTrackDetails } from '../shared/db/cart-similarity'
import { queryPreviewEmbeddingCounts, queryHasPreviewEmbeddings, queryNearestTracks } from './db'
// Vector search for clients that hold their own track embeddings (Harmonia): they send vectors of a shared
// track-embedding specification version, never audio, and get the previews' tracks ranked by cosine distance.
// Nothing from a request is stored or logged.
//
//   GET  /api/embeddings/versions       -> { versions: [{ version, coverage, count }] }
//   POST /api/embeddings/similar-tracks[?includeHeard=true] -> { version, tracks: [...] }
//
// API-key clients only (Authorization: Bearer fp_…), counted by the API-key rate limiter like every API-key request.
const router = Router()

const MAX_VECTORS = 50
const MAX_LIMIT = 200
const DEFAULT_LIMIT = 50
// What the client's vectors were computed from (the specification's `coverage`): a whole file or a store preview.
const QUERY_COVERAGES = ['full', 'preview']
// What this instance indexes: store previews.
const INDEX_COVERAGE = 'preview'

// The track as `queryTrackDetails` returns it: `released` is a DATE column, which node-postgres reads as a Date.
type SimilarTrackDetails = Omit<Track, 'released'> & { released: Date | string | null }

const embeddingVersions: Record<string, string> = EMBEDDING_VERSIONS
const typeByVersion: Record<string, string> = TYPE_BY_VERSION

// The session cookie also authenticates /api; these routes are for API-key clients only.
const requireApiKey = (req: Request, res: Response, next: NextFunction) => {
  if (!(req.headers.authorization ?? '').startsWith('Bearer fp_')) {
    return res.status(401).json({ error: 'api_key_required', message: 'Send a Fomo Player API key as a Bearer token' })
  }
  next()
}

const indexedVersions = async () =>
  (await queryPreviewEmbeddingCounts())
    .filter(({ type, count }) => embeddingVersions[type] && count > 0)
    .map(({ type, count }) => ({ version: embeddingVersions[type], coverage: INDEX_COVERAGE, count }))
    .sort((a, b) => a.version.localeCompare(b.version))

const isVector = (v: unknown) =>
  Array.isArray(v) &&
  v.length === EMBEDDING_DIMENSIONS &&
  v.every((x: unknown) => typeof x === 'number' && Number.isFinite(x)) &&
  v.some((x: unknown) => x !== 0)

// `includeHeard` query parameter: heard tracks are left out unless it is `true`.
const parseIncludeHeard = (value: unknown) => (value === undefined || value === 'false' ? false : value === 'true' ? true : null)

// The request body's problem, or undefined when it is valid.
const validationError = (body: unknown) => {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return 'The body must be a JSON object'
  const { version, coverage, vectors, limit } = body as Record<string, unknown>
  if (typeof version !== 'string' || version === '') return '`version` must be a specification version string'
  if (!QUERY_COVERAGES.includes(coverage as string)) return `\`coverage\` must be one of ${QUERY_COVERAGES.join(', ')}`
  if (!Array.isArray(vectors) || vectors.length < 1 || vectors.length > MAX_VECTORS) {
    return `\`vectors\` must be an array of 1 to ${MAX_VECTORS} vectors`
  }
  const bad = vectors.findIndex((v: unknown) => !isVector(v))
  if (bad !== -1) {
    return `\`vectors[${bad}]\` must have ${EMBEDDING_DIMENSIONS} finite numbers, not all zero`
  }
  if (limit !== undefined && !(Number.isInteger(limit) && (limit as number) >= 1 && (limit as number) <= MAX_LIMIT)) {
    return `\`limit\` must be an integer from 1 to ${MAX_LIMIT}`
  }
  return undefined
}

const trackUrl = (trackId: number) => `${frontendURL}/search?q=${encodeURIComponent(`track:${trackId}`)}`
const entities = (list: TrackArtist[] | undefined) => (list ?? []).map(({ id, name }) => ({ id, name }))
// node-postgres reads a DATE as local midnight; the calendar date is what was stored.
const isoDate = (date: Date | string | null) => {
  if (!date) return null
  if (!(date instanceof Date)) return String(date).slice(0, 10)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const resultTrack = (
  { trackId, distance, queryIndex }: { trackId: number; distance: number; queryIndex: number },
  details: SimilarTrackDetails,
) => ({
  id: trackId,
  url: trackUrl(trackId),
  distance,
  similarity: Math.max(0, 1 - distance),
  queryIndex,
  title: details.title,
  version: details.version ?? null,
  artists: entities(details.artists),
  remixers: entities(details.remixers),
  labels: entities(details.labels),
  releaseDate: isoDate(details.released),
  durationMs: details.duration ?? null,
  stores: (details.stores ?? []).map(({ name, code, url, release }) => ({
    name,
    code,
    url: url ?? null,
    releaseUrl: release?.url ?? null,
  })),
})

router.use(requireApiKey)

router.get('/versions', async (req, res) => {
  res.json({ versions: await indexedVersions() })
})

router.post('/similar-tracks', async ({ body, query, user }, res) => {
  const { id: userId } = user!
  const includeHeard = parseIncludeHeard(query.includeHeard)
  if (includeHeard === null) {
    return res.status(400).json({ error: 'invalid_request', message: '`includeHeard` must be true or false' })
  }
  const problem = validationError(body)
  if (problem) return res.status(400).json({ error: 'invalid_request', message: problem })

  const { version, vectors, limit = DEFAULT_LIMIT } = body as { version: string; vectors: number[][]; limit?: number }
  const type = typeByVersion[version]
  if (!type || !(await queryHasPreviewEmbeddings(type))) {
    return res.status(409).json({
      error: 'embedding_version_unsupported',
      message: `This instance does not index ${version}`,
      versions: await indexedVersions(),
    })
  }

  const nearest = await queryNearestTracks({ userId, type, vectors, limit, includeHeard })
  const details = new Map(
    (
      (await queryTrackDetails(
        userId,
        nearest.map(({ trackId }) => trackId),
      )) as SimilarTrackDetails[]
    ).map((t): [number, SimilarTrackDetails] => [t.id, t]),
  )
  res.json({
    version,
    tracks: nearest.filter(({ trackId }) => details.has(trackId)).map((n) => resultTrack(n, details.get(n.trackId)!)),
  })
})

export = router
