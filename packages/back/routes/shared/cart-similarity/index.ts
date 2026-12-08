import type { Track } from 'fomoplayer_shared/types'
import R = require('ramda')
import fomoplayerShared = require('fomoplayer_shared')
import { NotFound } from '../httpErrors'
import { parseStores } from '../request-params'
import g = require('./grouping')
import db = require('../db/cart-similarity')
import type { CandidateScores } from '../db/cart-similarity'
import { hasSearchFilters, hasSelectiveSearchFilters, queryFilteredTrackIds } from '../db/search'

const logger = fomoplayerShared.logger(__filename)

// Nearest previews fetched per group. pgvector caps hnsw.ef_search at 1000, which bounds one HNSW scan. Each scan
// costs roughly the same and reads its index pages from disk when they are not cached, so a fixed budget is split
// across the groups: more groups → a smaller pool per group.
const CANDIDATE_POOL_BUDGET = 1000
const MIN_POOL_PER_GROUP = 200
const MAX_POOL_PER_GROUP = 500
const poolSizeFor = (groupCount: number) =>
  Math.max(MIN_POOL_PER_GROUP, Math.min(MAX_POOL_PER_GROUP, Math.round(CANDIDATE_POOL_BUDGET / groupCount)))
const DEFAULT_RESULTS_PER_GROUP = 50
const MAX_RESULTS_PER_GROUP = 100
// With an artist, label, release, genre, key or bpm term the matching tracks are scored directly when there are at
// most this many of them. With more, or with only free text or stores, the nearest tracks are fetched as usual and the
// terms filter them.
const MAX_DIRECTLY_SCORED_TRACKS = 2000

interface Cart {
  id: number
  uuid: string
  name: string
}
interface CartTracks {
  total: number
  analysed: number
  used: number
  limit: number
}
export interface SimilarityGroup {
  index: number
  name: string
  size: number
  resultCount: number
  pushedAwayFrom: number
}
interface MapMember {
  trackId: number
  group: number
  x: number
  y: number
}
/** A track of the cart search results: the track-list shape plus its place among the cart's groups. */
export type CartSearchTrack = Track & {
  cartSearch: {
    group: number
    fit: number
    closerThan: number
    similarity: number
    nextGroup: number | null
    nextFit: number | null
    x: number
    y: number
  }
}

const parseIdList = (value: unknown) =>
  R.uniq(
    String(value || '')
      .split(',')
      .map((v) => parseInt(v, 10))
      .filter((v) => Number.isInteger(v) && v > 0),
  )

const parseBoolean = (value: unknown) => value === true || value === 'true' || value === '1'
// Heard tracks are hidden unless onlyNew is turned off explicitly (they were always hidden before the option existed).
const parseHideHeard = (onlyNew: unknown) => !(onlyNew === false || onlyNew === 'false' || onlyNew === '0')
const isMissing = (value: unknown) => value === undefined || value === null || value === ''

// True when the options are the ones a search gets by default: the groups chosen automatically, heard tracks hidden,
// known artists shown, no "Not this" tracks and no added-since limit. The background search started on opening a cart
// (warmCartSearch) runs with these.
export const hasDefaultCartSearchOptions = ({
  k,
  newArtistsOnly,
  onlyNew,
  misses,
  addedSince,
}: { k?: unknown; newArtistsOnly?: unknown; onlyNew?: unknown; misses?: unknown; addedSince?: unknown } = {}) =>
  isMissing(k) &&
  !parseBoolean(newArtistsOnly) &&
  parseHideHeard(onlyNew) &&
  (isMissing(misses) || (Array.isArray(misses) && misses.length === 0)) &&
  isMissing(addedSince)

// Group label: the two artists that appear most often among the group's tracks.
const groupName = (trackIds: number[], detailsById: Map<number, Track>) => {
  const counts = new Map<string, number>()
  for (const id of trackIds) {
    for (const artist of detailsById.get(id)?.artists || []) {
      if (artist?.name) counts.set(artist.name, (counts.get(artist.name) || 0) + 1)
    }
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 2)
  return top.map(([name]) => name).join(', ') || `Group`
}

const emptyResult = (cart: Cart, cartTracks: CartTracks, reason: string) => ({
  cart,
  cartTracks,
  limitPerGroup: 0,
  k: 0,
  autoK: 0,
  maxK: 0,
  groups: [] as SimilarityGroup[],
  tracks: [] as CartSearchTrack[],
  map: { members: [] as MapMember[] },
  excluded: { heard: 0, ignored: 0, purchased: 0, knownArtists: 0 },
  reason,
})

// The tracks to score: the nearest tracks to each group, filtered by the other search terms. With a selective term
// (artist, label, genre, …) every matching track is scored instead when there are few enough of them, so that e.g. a
// label's tracks are found even when none of them is among the nearest.
const findCandidateTrackIds = async ({
  cartId,
  queries,
  poolSize,
  query,
  stores,
  addedSince,
}: {
  cartId: number
  queries: number[][]
  poolSize: number
  query: string
  stores?: string[] | null
  addedSince?: string | Date | null
}) => {
  if (!hasSearchFilters(query, { stores, addedSince })) return db.queryNearestTrackIds({ cartId, queries, poolSize })
  if (hasSelectiveSearchFilters(query)) {
    const matching = await queryFilteredTrackIds(query, { stores, addedSince, limit: MAX_DIRECTLY_SCORED_TRACKS + 1 })
    if (matching.length <= MAX_DIRECTLY_SCORED_TRACKS) return matching
  }
  const nearest = await db.queryNearestTrackIds({ cartId, queries, poolSize })
  return queryFilteredTrackIds(query, { stores, addedSince, trackIds: nearest })
}

/**
 * Tracks similar to a cart, searched per group of similar cart tracks.
 *
 * @param {object} options
 * @param {number} options.userId
 * @param {string} options.cartUuid
 * @param {number} [options.k] number of groups; defaults to the best-separated split
 * @param {boolean} [options.newArtistsOnly] hide tracks by followed or purchased artists
 * @param {boolean|string} [options.onlyNew] hide heard tracks; on unless 'false' (heard tracks were always hidden)
 * @param {number[]|string} [options.misses] session "Not this" track ids; the search is pushed away from them
 * @param {number} [options.limit] results per group
 * @param {string} [options.query] the whole search query: its other terms (text, artist, label, …) filter the results
 * @param {string[]} [options.stores] only tracks from these stores
 * @param {string} [options.addedSince] only tracks added after this time
 */
export const searchSimilarToCart = async ({
  userId,
  cartUuid,
  k,
  newArtistsOnly,
  onlyNew,
  misses,
  limit,
  query = '',
  stores,
  addedSince,
}: {
  userId: number
  cartUuid: string
  k?: number | string
  newArtistsOnly?: boolean | string
  onlyNew?: boolean | string
  misses?: number[] | string | unknown
  limit?: number | string
  query?: string
  stores?: string[] | null
  addedSince?: string | Date | null
}) => {
  const cart = await db.queryUserCartByUuid(userId, cartUuid)
  if (!cart) throw new NotFound(`Cart not found: ${cartUuid}`)

  // Independent queries run in parallel: each one mostly waits for disk reads.
  const [members, counts, cachedCollectionMean] = await Promise.all([
    db.queryCartTrackEmbeddings(cart.id),
    db.queryCartTrackCounts(cart.id),
    db.queryCollectionMean(userId),
  ])
  // The groups are formed from the most recently added analysed tracks only.
  const cartTracks = { ...counts, used: members.length, limit: db.MAX_GROUPED_TRACKS }
  if (members.length < 2) {
    return emptyResult(cart, cartTracks, 'The cart needs at least two analysed tracks to find similar tracks.')
  }

  const collectionMean = cachedCollectionMean || g.meanVector(members.map((m) => m.embedding))
  const vectors = g.centre(
    members.map((m) => m.embedding),
    collectionMean,
  )
  const merges = g.wardLinkage(vectors)
  const maxK = g.maxGroupCount(members.length)
  const autoK = g.chooseAutoK(vectors, merges)
  const requestedK = parseInt(k as string, 10)
  const groupCount = Number.isInteger(requestedK) ? Math.max(1, Math.min(maxK, requestedK)) : autoK
  const labels = g.cutTree(merges, members.length, groupCount)

  const groupMembers = Array.from({ length: groupCount }, (): number[] => [])
  labels.forEach((label, i) => groupMembers[label].push(i))

  // Session misses: assign each to its nearest group and push that group's centroid away from it.
  const missIds = parseIdList(Array.isArray(misses) ? misses.join(',') : misses)
  const missVectors = g.centre(
    (await db.queryTrackEmbeddings(missIds)).map((m) => m.embedding),
    collectionMean,
  )
  const plainCentroids = groupMembers.map((idx) => g.pushedCentroid(idx.map((i) => vectors[i])))
  const missesByGroup = groupMembers.map((): number[][] => [])
  for (const v of missVectors) missesByGroup[g.rankGroups(v, plainCentroids)[0].group].push(v)
  const centroids = groupMembers.map((idx, gi) =>
    g.pushedCentroid(
      idx.map((i) => vectors[i]),
      missesByGroup[gi],
    ),
  )

  // Leave-one-out similarities of each group's own tracks: the scale for Fit and "closer than".
  const loo = groupMembers.map((idx) => g.leaveOneOutSimilarities(idx.map((i) => vectors[i])))
  const looMedian = loo.map(g.median)

  // The HNSW index is on raw vectors: query it with the point a typical group track would have in raw space.
  const rawRadius = R.mean(
    members.map((m) =>
      Math.sqrt(g.dot(g.subtract(m.embedding, collectionMean), g.subtract(m.embedding, collectionMean))),
    ),
  )
  const queries = centroids.map((c) => collectionMean.map((x, i) => x + c[i] * rawRadius))

  const { mean: pcaMean, axes } = g.pcaAxes(vectors)
  const candidateTrackIds = await findCandidateTrackIds({
    cartId: cart.id,
    queries,
    poolSize: poolSizeFor(groupCount),
    query,
    stores,
    addedSince,
  })
  const candidates = await db.scoreCandidates({
    userId,
    cartId: cart.id,
    trackIds: candidateTrackIds,
    centroids,
    mean: collectionMean,
    axes,
    excludeTrackIds: missIds,
  })

  const showNewOnly = parseBoolean(newArtistsOnly)
  const hideHeard = parseHideHeard(onlyNew)
  const excluded = { heard: 0, ignored: 0, purchased: 0, knownArtists: 0 }
  const visible: CandidateScores[] = []
  for (const c of candidates) {
    const heard = hideHeard && c.heard
    if (heard) excluded.heard++
    if (c.ignored) excluded.ignored++
    if (c.purchased) excluded.purchased++
    if (heard || c.ignored || c.purchased) continue
    if (showNewOnly && (c.artist_followed || c.artist_purchased)) {
      excluded.knownArtists++
      continue
    }
    visible.push(c)
  }

  const scored = visible.map((c) => {
    const sims = c.similarities.map(Number)
    const ranked = sims.map((similarity, group) => ({ group, similarity })).sort((a, b) => b.similarity - a.similarity)
    const [best, next] = ranked
    return {
      trackId: c.track_id,
      group: best.group,
      similarity: best.similarity,
      fit: g.fitScore(best.similarity, looMedian[best.group]),
      closerThan: g.closerThan(best.similarity, loo[best.group]),
      nextGroup: next ? next.group : null,
      nextFit: next ? g.fitScore(next.similarity, looMedian[next.group]) : null,
      projection: c.projection.map((v, a) => Number(v) - g.dot(pcaMean, axes[a])),
    }
  })

  const perGroupLimit = Math.max(
    1,
    Math.min(MAX_RESULTS_PER_GROUP, parseInt(limit as string, 10) || DEFAULT_RESULTS_PER_GROUP),
  )
  const perGroup = groupMembers.map((_, gi) =>
    scored
      .filter((s) => s.group === gi)
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, perGroupLimit),
  )
  const results = perGroup.flat().sort((a, b) => b.fit - a.fit || b.similarity - a.similarity)

  // Map coordinates: cart tracks and results projected on the same axes, scaled together.
  const memberPoints = vectors.map((v) => axes.map((w) => g.dot(v, w) - g.dot(pcaMean, w)))
  const coords = g.scaleToUnit([...memberPoints, ...results.map((r) => r.projection)])

  const memberIds = members.map((m) => m.trackId)
  const details = await db.queryTrackDetails(userId, [...results.map((r) => r.trackId), ...memberIds])
  const detailsById = new Map(details.map((d): [number, Track] => [d.id, d]))

  const groups = groupMembers.map((idx, gi) => {
    const trackIds = idx.map((i) => memberIds[i])
    return {
      index: gi,
      name: groupName(trackIds, detailsById),
      size: idx.length,
      resultCount: perGroup[gi].length,
      pushedAwayFrom: missesByGroup[gi].length,
    }
  })

  const tracks = results
    .map((r, i) => {
      const track = detailsById.get(r.trackId)
      if (!track) return null
      const { x, y } = coords[memberPoints.length + i]
      return {
        ...track,
        cartSearch: {
          group: r.group,
          fit: r.fit,
          closerThan: r.closerThan,
          similarity: Math.round(r.similarity * 1000) / 1000,
          nextGroup: r.nextGroup,
          nextFit: r.nextFit,
          x,
          y,
        },
      }
    })
    .filter((t): t is CartSearchTrack => t !== null)

  return {
    cart,
    cartTracks,
    limitPerGroup: perGroupLimit,
    k: groupCount,
    autoK,
    maxK,
    groups,
    tracks,
    map: {
      members: memberIds.map((trackId, i) => ({ trackId, group: labels[i], x: coords[i].x, y: coords[i].y })),
    },
    excluded,
  }
}

// "Find similar" on a cart is started when its owner opens the cart. With a cold database cache the search takes
// 20-30 s, mostly reading the nearest-neighbour index and the collection's embeddings from disk, and the cache goes
// cold again within a minute or two because other database work pushes the index out (measured 2026-12-07). So the
// search runs in the background when the cart is opened, and the first plain "Find similar" on that cart (no other
// terms or options) takes its result, waiting for it when it is still running. It also leaves the cache warm for
// the searches that follow.
//
// At most one background search per user runs at a time and a cart is searched at most once per `intervalMs`. A result
// is not used when it is older than `maxAgeMs` (heard and ignored tracks would be out of date) or when tracks were
// added to or removed from the cart since the search started.
const CART_SEARCH_WARM_INTERVAL_MS = 2 * 60 * 1000
const CART_SEARCH_WARM_MAX_AGE_MS = 5 * 60 * 1000

type CartSearchResult = Awaited<ReturnType<typeof searchSimilarToCart>>
type CartSearchOptions = Parameters<typeof searchSimilarToCart>[0]
type WarmOptions = { stores?: unknown }
type WarmEntry = { version: Promise<string | null>; result: Promise<CartSearchResult>; finishedAt: number | undefined }

export const createCartSearchWarmer = ({
  search = (options: CartSearchOptions) => searchSimilarToCart(options),
  cartVersion = (userId: number, cartUuid: string) => db.queryCartVersion(userId, cartUuid),
  intervalMs = CART_SEARCH_WARM_INTERVAL_MS,
  maxAgeMs = CART_SEARCH_WARM_MAX_AGE_MS,
  now = Date.now,
  log = logger as { error: (message: string, meta?: unknown) => void },
}: {
  search?: (options: CartSearchOptions) => Promise<CartSearchResult>
  cartVersion?: (userId: number, cartUuid: string) => Promise<string | null> | string | null
  intervalMs?: number
  maxAgeMs?: number
  now?: () => number
  log?: { error: (message: string, meta?: unknown) => void }
} = {}) => {
  const lastStarted = new Map<string, number>()
  const runningUsers = new Set<number>()
  // Key → { version: Promise of the cart's version when the search started, result: Promise, finishedAt: time or
  // undefined while running }
  const results = new Map<string, WarmEntry>()
  const resultKey = (userId: number, cartUuid: string, stores: unknown) =>
    `${userId}:${String(cartUuid).toLowerCase()}:${(parseStores(stores) || []).sort().join(',')}`
  // The stores as the search takes them (it parses them again).
  const searchStores = (stores: unknown) => stores as string[] | null | undefined

  const warm = (userId: number | undefined | null, cartUuid: string, { stores }: WarmOptions = {}): Promise<void> => {
    if (userId === undefined || userId === null || runningUsers.has(userId)) return Promise.resolve()
    const cartKey = `${userId}:${String(cartUuid).toLowerCase()}`
    const time = now()
    if (lastStarted.has(cartKey) && time - lastStarted.get(cartKey)! < intervalMs) return Promise.resolve()
    for (const [k, t] of lastStarted) if (time - t >= intervalMs) lastStarted.delete(k)
    for (const [k, r] of results) if (r.finishedAt !== undefined && time - r.finishedAt > maxAgeMs) results.delete(k)
    lastStarted.set(cartKey, time)
    runningUsers.add(userId)

    const key = resultKey(userId, cartUuid, stores)
    const version = new Promise<string | null>((resolve) => resolve(cartVersion(userId, cartUuid)))
    const result = version.then(() =>
      search({ userId, cartUuid, stores: searchStores(stores), query: `cart:~${cartUuid}` }),
    )
    const entry: WarmEntry = { version, result, finishedAt: undefined }
    results.set(key, entry)
    return result
      .then(
        () => {
          entry.finishedAt = now()
        },
        (e) => {
          if (results.get(key) === entry) results.delete(key)
          // Not the user's cart (a public cart opened by someone else): nothing to search.
          if (!(e instanceof NotFound))
            log.error('Searching for tracks similar to the opened cart failed', { userId, cartUuid, error: e })
        },
      )
      .finally(() => runningUsers.delete(userId))
  }

  // The background search's result for a plain "Find similar" on the cart, once: undefined when there is none or it is
  // too old. A search still running is returned too, so the caller waits for it. When it failed or the cart changed
  // since it started, the cart is searched again.
  const take = (
    userId: number,
    cartUuid: string,
    { stores }: WarmOptions = {},
  ): Promise<CartSearchResult> | undefined => {
    const key = resultKey(userId, cartUuid, stores)
    const entry = results.get(key)
    if (!entry) return undefined
    results.delete(key)
    if (entry.finishedAt !== undefined && now() - entry.finishedAt > maxAgeMs) return undefined
    const searchAgain = () => search({ userId, cartUuid, stores: searchStores(stores), query: `cart:~${cartUuid}` })
    return Promise.all([entry.version, entry.result, cartVersion(userId, cartUuid)]).then(
      ([before, result, current]) => (before === current ? result : searchAgain()),
      searchAgain,
    )
  }

  return { warm, take }
}

const cartSearchWarmer = createCartSearchWarmer()
export const warmCartSearch = cartSearchWarmer.warm
export const takeWarmedCartSearch = cartSearchWarmer.take
