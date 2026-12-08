import type { SQLStatement } from 'sql-template-strings'
import type { Connection } from 'pg-using-bluebird'
import type { Track } from 'fomoplayer_shared/types'
import shared = require('fomoplayer_shared')
const pg = shared.db.pg
import sql from 'sql-template-strings'
import BPromise = require('bluebird')
import R = require('ramda')
const logger = shared.logger(__filename)
import { NotFound } from '../httpErrors'

// TODO: would it be possible to somehow derive these from the track_details function?
const aliasToColumn: Record<string, string> = {
  published: 'store__track_published',
  released: 'store__track_released',
  added: 'track_added',
  title: 'track_title',
  heard: 'user__track_heard',
}

// Options of the track search routes. Paging values arrive as query strings or numbers.
export interface SearchOptions {
  limit?: string | number
  offset?: string | number
  sort?: string
  userId?: number
  addedSince?: string | Date | null
  onlyNew?: boolean | string
  stores?: string[] | null
  k?: number
  newArtistsOnly?: boolean | string
  misses?: unknown
}

// Field filters, fuzzy filters and free text of a search query, shared by the track search and the cart search.
const parseSearchFilters = (originalQueryString: string) => {
  const fieldFilters: string[][] = originalQueryString.match(/(\S+:\S+)+?/g)?.map((s) => s.split(':')) || []
  const queryString = originalQueryString.replace(/(\S+:\S+)\s*/g, '').trim()

  const hasUnresolvedEntityFilter = fieldFilters.some(([key, value]) => {
    if (!['artist', 'label', 'release', 'track', 'genre'].includes(key)) return false
    const numericPart = value.startsWith('~') ? value.slice(1) : value
    return !/^\d+$/.test(numericPart)
  })

  const idFilters = fieldFilters.filter(
    ([key, value]) => ['artist', 'label', 'release', 'track'].includes(key) && /^\d+$/.test(value),
  )

  const genreFilters = fieldFilters
    .filter(([key, value]) => key === 'genre' && /^\d+$/.test(value))
    .map(
      ([, value]) =>
        sql`EXISTS (SELECT 1 FROM track__genre t2 WHERE t2.track_id = track.track_id AND t2.genre_id = ${parseInt(value, 10)})`,
    )

  const keyToJoinsLookup: Record<string, SQLStatement> = {
    bpm: sql``,
    key: sql`NATURAL JOIN track__key NATURAL JOIN key NATURAL JOIN key_name`,
  }

  const keyToQueryFnLookup: Record<string, (value: string) => SQLStatement> = {
    bpm: (value) =>
      sql`LEAST(ABS(store__track_bpm - ${value}), ABS(store__track_bpm * 2 - ${value}), ABS(store__track_bpm - ${value} * 2)) < 5`,
    key: (value) =>
      sql`key_id IN (
        SELECT k.key_id FROM KEY k, (
          SELECT key.key_id, key_key FROM key NATURAL JOIN key_name WHERE LOWER(key_name) = LOWER(${value})
        ) sk WHERE ABS((k.key_key).chord_number - (sk.key_key).chord_number) <= 1
      )`,
  }

  const fuzzyFilters = fieldFilters
    .filter(([key, value]) => ['bpm', 'key'].includes(key) && value.startsWith('~'))
    .map(([key, value]) => [key, value.substring(1)])
  const fuzzyFilterQueries = fuzzyFilters.map(([key, value]) => keyToQueryFnLookup[key](value))
  const fuzzyFilterJoins = fuzzyFilters.map(([key]) => keyToJoinsLookup[key])

  const exactKeyFilters = fieldFilters
    .filter(([key, value]) => key === 'key' && !value.startsWith('~'))
    .map(
      ([, value]) =>
        sql`EXISTS (SELECT 1 FROM track__key JOIN key ON track__key.key_id = key.key_id JOIN key_name kn ON key.key_id = kn.key_id WHERE track__key.track_id = track.track_id AND LOWER(kn.key_name) = LOWER(${value}))`,
    )

  const bpmRangeFilters = fieldFilters
    .filter(([key, value]) => key === 'bpm' && /^\d+-\d+$/.test(value))
    .map(([, value]) => {
      const [min, max] = value.split('-').map(Number)
      return sql`store__track_bpm BETWEEN ${min} AND ${max}`
    })

  const bpmExactFilters = fieldFilters
    .filter(([key, value]) => key === 'bpm' && /^\d+(?:\.\d+)?$/.test(value))
    .map(([, value]) => sql`store__track_bpm = ${Number(value)}`)
  const exactFilterGroups = [exactKeyFilters, bpmRangeFilters, bpmExactFilters, genreFilters]

  return {
    fieldFilters,
    queryString,
    hasUnresolvedEntityFilter,
    idFilters,
    fuzzyFilters,
    fuzzyFilterQueries,
    fuzzyFilterJoins,
    exactFilterGroups,
  }
}

const idFilterToTable: Record<string, string> = {
  artist: 'track__artist',
  label: 'track__label',
  release: 'release__track',
}

// Appends the artist / label / release / track id filters and the fuzzy and exact (key, bpm, genre) filters as
// AND conditions.
type SearchFilters = ReturnType<typeof parseSearchFilters>

const appendFieldFilters = (
  query: SQLStatement,
  tx: Pick<Connection, 'escapeIdentifier'>,
  { idFilters, fuzzyFilterQueries, exactFilterGroups }: SearchFilters,
) => {
  for (const idFilter of idFilters) {
    if (idFilter[0] === 'track') {
      query.append(sql` AND track.track_id = ${idFilter[1]}`)
    } else {
      const junctionTable = idFilterToTable[idFilter[0]]
      query.append(
        ` AND EXISTS (SELECT 1 FROM ${tx.escapeIdentifier(junctionTable)} t2 WHERE t2.track_id = track.track_id AND t2.${tx.escapeIdentifier(
          `${idFilter[0]}_id`,
        )} = `,
      )
      query.append(sql`${idFilter[1]}`)
      query.append(`)`)
    }
  }
  if (fuzzyFilterQueries.length > 0) {
    query.append(' AND ')
    R.intersperse<string | SQLStatement>(' AND ', fuzzyFilterQueries).forEach((q) => query.append(q))
    query.append(' ')
  }
  exactFilterGroups.forEach((filters) => {
    if (filters.length > 0) {
      query.append(' AND ')
      R.intersperse<string | SQLStatement>(' AND ', filters).forEach((q) => query.append(q))
    }
  })
}

// Appends the free-text match as a HAVING clause. Name fields of entity types that are already filtered by id are
// left out: otherwise e.g. artist:1 techno would match ALL tracks by "Techno Artist" because the artist name itself
// contains "techno", making the text filter a no-op.
const appendTextFilter = (query: SQLStatement, { idFilters, queryString }: SearchFilters) => {
  if (queryString === '') return
  const filteredEntityTypes = new Set(idFilters.map(([type]) => type))
  const textParts = [`track_title || ' ' || COALESCE(track_version, '')`]
  if (!filteredEntityTypes.has('artist')) textParts.push(`STRING_AGG(artist_name, ' ')`)
  if (!filteredEntityTypes.has('release')) textParts.push(`STRING_AGG(release_name, ' ')`)
  if (!filteredEntityTypes.has('label')) textParts.push(`STRING_AGG(COALESCE(label_name, ''), ' ')`)
  query.append(
    ` HAVING TO_TSVECTOR('simple', unaccent(${textParts.join(` || ' ' || `)})) @@ websearch_to_tsquery('simple', unaccent(`,
  )
  query.append(sql`${queryString}`)
  query.append(`))`)
}

// Search terms that narrow the catalogue (free text, field filters, stores, added since). The similarity terms
// (cart:~, track:~) are not filters.
const SIMILARITY_TERM = /(?:cart|track):~\S+\s*/gi
const stripSimilarityTerms = (originalQueryString: string) => originalQueryString.replace(SIMILARITY_TERM, '').trim()

export const hasSearchFilters = (
  originalQueryString: string,
  { stores, addedSince }: { stores?: string[] | null; addedSince?: string | Date | null } = {},
) =>
  stripSimilarityTerms(originalQueryString) !== '' || Boolean(addedSince) || (stores !== undefined && stores !== null)

// Field filters that pick tracks through an index (artist, label, release, track, genre, key, bpm). Free text and
// stores are not selective: matching them scans most of the catalogue.
const SELECTIVE_FIELDS = ['artist', 'label', 'release', 'track', 'genre', 'key', 'bpm']
export const hasSelectiveSearchFilters = (originalQueryString: string) =>
  parseSearchFilters(stripSimilarityTerms(originalQueryString)).fieldFilters.some(([key]) =>
    SELECTIVE_FIELDS.includes(key),
  )

/**
 * Ids of the tracks that match the filters of a search query (similarity terms are ignored).
 *
 * @param {string} originalQueryString
 * @param {object} options
 * @param {number[]} [options.trackIds] only consider these tracks
 * @param {number} [options.limit] at most this many ids, newest first
 * @returns {Promise<number[]>}
 */
export const queryFilteredTrackIds = async (
  originalQueryString: string,
  {
    stores,
    addedSince,
    trackIds,
    limit,
  }: { stores?: string[] | null; addedSince?: string | Date | null; trackIds?: number[]; limit?: number } = {},
): Promise<number[]> => {
  const filters = parseSearchFilters(stripSimilarityTerms(originalQueryString))
  if (filters.hasUnresolvedEntityFilter) return []
  if (trackIds && trackIds.length === 0) return []
  return BPromise.using(pg.getTransaction(), async (tx) => {
    // language=PostgreSQL
    const query = sql`-- queryFilteredTrackIds
SELECT track_id
FROM
  track
  NATURAL JOIN store__track
  NATURAL JOIN store
`
    // The names are only needed for the free-text match.
    if (filters.queryString !== '') {
      // language=PostgreSQL
      query.append(sql`
  NATURAL JOIN track__artist
  NATURAL JOIN artist
  NATURAL LEFT JOIN track__label
  NATURAL LEFT JOIN label
  NATURAL LEFT JOIN release__track
  NATURAL LEFT JOIN release
`)
    }
    R.intersperse<string | SQLStatement>(' ', filters.fuzzyFilterJoins).forEach((join) => query.append(join))
    // language=PostgreSQL
    query.append(sql`
WHERE (${addedSince || null}::TIMESTAMPTZ IS NULL OR track_added > ${addedSince || null}::TIMESTAMPTZ)
  AND (${stores} :: TEXT IS NULL OR LOWER(store_name) = ANY(${stores}))
  AND (${trackIds || null}::INT[] IS NULL OR track.track_id = ANY(${trackIds || null}::INT[]))`)
    appendFieldFilters(query, tx, filters)
    query.append(` GROUP BY track_id, track_title, track_version `)
    appendTextFilter(query, filters)
    query.append(` ORDER BY track_id DESC `)
    if (limit) query.append(sql` LIMIT ${limit}`)
    return (await tx.queryRowsAsync<{ track_id: number }>(query)).map(({ track_id }) => track_id)
  })
}

const CART_SEARCH_TERM = /cart:~([0-9a-f-]{36})/i

// cart:~<uuid> searches by a whole cart: the cart is split into groups of similar tracks and each group is searched
// separately. The other terms of the query filter the results. Returns the Fit-ordered tracks and the grouping, or
// undefined when the query has no cart term.
const searchByCart = async (
  originalQueryString: string,
  { offset, userId, addedSince, stores, k, newArtistsOnly, onlyNew, misses }: SearchOptions = {},
) => {
  const cartUuid = originalQueryString.match(CART_SEARCH_TERM)?.[1]
  if (!cartUuid) return undefined
  // Every result is returned at once, ordered by Fit; there is no further page.
  if (parseInt(offset as string, 10) > 0) return { tracks: [] as Track[], cartSearch: null }
  const {
    searchSimilarToCart,
    takeWarmedCartSearch,
    hasDefaultCartSearchOptions,
  }: typeof import('../cart-similarity') = require('../cart-similarity')
  // A plain "Find similar" (the cart term alone, default options) takes the search started when the cart was opened.
  const plain =
    originalQueryString.trim().toLowerCase() === `cart:~${cartUuid.toLowerCase()}` &&
    hasDefaultCartSearchOptions({ k, newArtistsOnly, onlyNew, misses, addedSince })
  try {
    const { tracks, ...cartSearch } = await ((plain && takeWarmedCartSearch(userId as number, cartUuid, { stores })) ||
      searchSimilarToCart({
        userId: userId as number, // the cart search routes are authenticated; an unknown cart is a NotFound below
        cartUuid,
        k,
        newArtistsOnly,
        onlyNew,
        misses,
        query: originalQueryString,
        stores,
        addedSince,
      }))
    return { tracks, cartSearch }
  } catch (e) {
    if (e instanceof NotFound) return { tracks: [] as Track[], cartSearch: null }
    throw e
  }
}

/**
 * Track search response, in the same envelope as the user's track lists: `{ tracks, page: { offset, limit, total },
 * meta }`. `total` is the number of tracks the search can page through (for a track:~ search, those in its nearest
 * neighbour pool).
 *
 * A cart search (cart:~<uuid>) returns every result at once, ordered by Fit: `page.limit` is the most results it can
 * return (results per group × groups), `page.total` the number returned, and `meta.cartSearch` holds the groups, the
 * map and the excluded counts (null when the cart is not found).
 */
export const searchForTracksResponse = async (originalQueryString: string, options: SearchOptions = {}) => {
  const cart = await searchByCart(originalQueryString, options)
  if (cart) {
    const { tracks, cartSearch } = cart
    const offset = parseInt(options.offset as string, 10) || 0
    const limit = cartSearch ? cartSearch.limitPerGroup * cartSearch.k : 0
    return { tracks, page: { offset, limit, total: offset + tracks.length }, meta: { cartSearch } }
  }
  const { tracks, total, limit, offset } = await searchTrackPage(originalQueryString, options)
  return { tracks, page: { offset, limit, total }, meta: {} }
}

export const searchForTracks = async (originalQueryString: string, options: SearchOptions = {}) => {
  const cartSearch = await searchByCart(originalQueryString, options)
  if (cartSearch) return cartSearch.tracks
  return (await searchTrackPage(originalQueryString, options)).tracks
}

// One page of a (non-cart) track search and the total number of matching tracks. The total is counted with the same
// filters in a separate query that runs alongside the page query.
const searchTrackPage = async (
  originalQueryString: string,
  { limit: l, offset: o, sort: s, userId, addedSince, onlyNew, newArtistsOnly, stores = undefined }: SearchOptions = {},
): Promise<{ tracks: Track[]; total: number; limit: number; offset: number }> => {
  const addedSinceValue = addedSince || null
  const similaritySearchTrackId = originalQueryString.match(/track:~(\d+)/)?.[1]
  // track:~ only: leave out tracks by an artist the user follows or has purchased from (the reference track stays).
  const hideKnownArtists = newArtistsOnly === true || newArtistsOnly === 'true'

  // Hardcoded production embedding type: the only type currently generated for previews.
  // Filtering on it keeps cross-model vectors from being compared and makes the reference
  // selection deterministic.
  const PRODUCTION_EMBEDDING_TYPE = 'discogs_multi_embeddings-effnet-bs64-1'

  // Candidate pool size for the two-phase ANN similarity search. Phase one pulls the N
  // nearest preview embeddings via the HNSW index; the catalogue joins and user filters
  // (store / onlyNew / text / bpm / key / id) are applied afterwards, so the pool is sized
  // larger than a result page to keep recall reasonable when filters are selective. Raise
  // this (and consider SET LOCAL hnsw.ef_search) if narrow filters start returning short pages.
  const ANN_CANDIDATE_POOL_SIZE = 1000

  const limit = parseInt(l as string, 10) || 100
  const offset = parseInt(o as string, 10) || 0

  const filters = parseSearchFilters(originalQueryString)
  const { hasUnresolvedEntityFilter, fuzzyFilterJoins } = filters
  if (hasUnresolvedEntityFilter) return { tracks: [], total: 0, limit, offset }
  const sortParameters = getSortParameters(s || '-released')
  const sortColumns = sortParameters
    .map(([alias, order]) => {
      const column = aliasToColumn[alias]
      return column ? [column, order] : null
    })
    .filter((i): i is string[] => i !== null)

  // Builds the page query, or with `count` the query that counts every matching track (no sorting or paging).
  const buildQuery = (tx: Pick<Connection, 'escapeIdentifier'>, { count }: { count: boolean }) => {
    // The joins and WHERE conditions of a non-similarity search, shared by the page and the count.
    const appendMatchFilters = (query: SQLStatement) => {
      R.intersperse<string | SQLStatement>(' ', fuzzyFilterJoins).forEach((join) => query.append(join))
      // language=PostgreSQL
      query.append(sql`
 WHERE
(${addedSinceValue}::TIMESTAMPTZ IS NULL OR track_added > ${addedSinceValue}::TIMESTAMPTZ)
AND (${Boolean(onlyNew)}::BOOLEAN <> TRUE OR user__track_heard IS NULL)
AND (meta_account_user_id = ${userId}::INT OR meta_account_user_id IS NULL)
AND (${stores} :: TEXT IS NULL OR LOWER(store_name) = ANY(${stores}))
         `)
      appendFieldFilters(query, tx, filters)
    }

    // language=PostgreSQL
    let query = sql`
      -- searchForSimilarTracks
WITH logged_user AS (SELECT ${userId}::INT AS meta_account_user_id)
`

    if (similaritySearchTrackId) {
      // Two-phase ANN. Phase one (ann_candidates) pulls the nearest preview embeddings
      // using the HNSW index (idx_store__track_preview_embedding_hnsw_cosine). A bare
      // `ORDER BY embedding <=> reference LIMIT N` is the only shape pgvector's HNSW index
      // can accelerate — the previous single-CTE version wrapped the distance in
      // MIN()/GROUP BY and placed the catalogue joins ahead of the ORDER BY, which forced a
      // full sequential scan of the (now large) embedding table. Phase two (similar_tracks)
      // applies the catalogue joins and user filters to just the candidate pool and collapses
      // previews to tracks via MIN(similarity).
      // language=PostgreSQL
      query.append(sql`
, reference AS
  (SELECT store__track_preview_embedding AS reference_embedding
   FROM
     store__track_preview_embedding
     NATURAL JOIN store__track_preview
     NATURAL JOIN store__track
   WHERE track_id = ${similaritySearchTrackId}
     AND store__track_preview_embedding_type = ${PRODUCTION_EMBEDDING_TYPE}
   LIMIT 1)
 , ann_candidates AS
  (SELECT store__track_preview_id
        , store__track_preview_embedding <=> (SELECT reference_embedding FROM reference) AS similarity
   FROM store__track_preview_embedding
   WHERE store__track_preview_embedding_type = ${PRODUCTION_EMBEDDING_TYPE}
   ORDER BY store__track_preview_embedding <=> (SELECT reference_embedding FROM reference)
   LIMIT ${ANN_CANDIDATE_POOL_SIZE})
 , similar_tracks AS
  (SELECT track_id
        , MIN(similarity) AS similarity
   FROM
     ann_candidates
     NATURAL JOIN store__track_preview
     NATURAL JOIN store__track
     NATURAL JOIN track
     NATURAL JOIN store
     NATURAL JOIN track__artist
     NATURAL JOIN artist
     NATURAL LEFT JOIN track__label
     NATURAL LEFT JOIN label
     NATURAL LEFT JOIN release__track
     NATURAL LEFT JOIN release
     `)

      R.intersperse<string | SQLStatement>(' ', fuzzyFilterJoins).forEach((join) => query.append(join))

      // language=PostgreSQL
      query.append(sql`
     NATURAL LEFT JOIN (user__track NATURAL JOIN logged_user)
   WHERE (${addedSinceValue}::TIMESTAMPTZ IS NULL OR track_added > ${addedSinceValue}::TIMESTAMPTZ)
     AND (${Boolean(onlyNew)}::BOOLEAN <> TRUE OR user__track_heard IS NULL OR track_id = ${similaritySearchTrackId})
     AND (meta_account_user_id = ${userId}::INT OR meta_account_user_id IS NULL)
     AND (${stores} :: TEXT IS NULL OR LOWER(store_name) = ANY(${stores}))`)

      if (hideKnownArtists) {
        // language=PostgreSQL
        query.append(sql`
     AND (track.track_id = ${similaritySearchTrackId}
       OR NOT EXISTS (SELECT 1
                      FROM track__artist ta
                      WHERE ta.track_id = track.track_id
                        AND (ta.artist_id IN (SELECT sa.artist_id
                                              FROM store__artist_watch__user wu
                                                     JOIN store__artist_watch w USING (store__artist_watch_id)
                                                     JOIN store__artist sa USING (store__artist_id)
                                              WHERE wu.meta_account_user_id = ${userId})
                          OR ta.artist_id IN (SELECT pa.artist_id
                                              FROM track__cart
                                                     NATURAL JOIN cart
                                                     JOIN track__artist pa USING (track_id)
                                              WHERE cart.meta_account_user_id = ${userId}
                                                AND cart_is_purchased))))`)
      }

      appendFieldFilters(query, tx, filters)

      // language=PostgreSQL
      query.append(sql`
   GROUP BY track_id, user__track_heard`)

      appendTextFilter(query, filters)

      if (count) {
        query.append(sql`)
SELECT COUNT(*)::INT AS total FROM similar_tracks`)
        return query
      }

      query.append(sql`
   ORDER BY MIN(similarity) NULLS LAST
   LIMIT ${limit} OFFSET ${offset})
`)
    }

    if (count && !similaritySearchTrackId) {
      query.append(sql`--countSearchMatches
SELECT COUNT(DISTINCT track_id)::INT AS total
FROM (SELECT track_id
      FROM
        track
        NATURAL JOIN track__artist
        NATURAL JOIN artist
        NATURAL JOIN store__track
        NATURAL JOIN store
        NATURAL LEFT JOIN track__label
        NATURAL LEFT JOIN label
        NATURAL LEFT JOIN release__track
        NATURAL LEFT JOIN release
        NATURAL LEFT JOIN (user__track NATURAL JOIN logged_user)
`)
      appendMatchFilters(query)
      query.append(sql` GROUP BY track_id, track_title, track_version `)
      appendTextFilter(query, filters)
      query.append(sql`) matches`)
      return query
    }

    query.append(sql`--searchForTracks
SELECT track_id          AS id
     , td.*
     , user__track_heard AS heard
     , COALESCE(user_track_carts.carts, '[]'::JSON) AS carts`)

    if (similaritySearchTrackId) {
      query.append(sql`, similarity `)
    }

    query.append(sql`
FROM
  track_details
  JOIN JSON_TO_RECORD(track_details) AS td ( track_id INT, title TEXT, duration INT, added DATE, artists JSON
                                           , version TEXT, labels JSON, remixers JSON, releases JSON, keys JSON
                                           , genres JSON, previews JSON, stores JSON, released DATE, published DATE
                                           , source_details JSON)
       USING (track_id)
  NATURAL LEFT JOIN (
    user__track NATURAL JOIN logged_user
  )
  LEFT JOIN (
    SELECT track_id, JSON_AGG(JSON_BUILD_OBJECT('uuid', cart_uuid)) AS carts
    FROM track__cart NATURAL JOIN cart
    WHERE cart.meta_account_user_id = ${userId} AND cart_deleted IS NULL
    GROUP BY track_id
  ) user_track_carts USING (track_id)
`)

    if (similaritySearchTrackId) {
      query.append(sql` NATURAL JOIN similar_tracks
      ORDER BY similarity NULLS LAST `)
    } else {
      query.append(sql`
 WHERE track_id IN
      (SELECT track_id
       FROM
         track
         NATURAL JOIN track__artist
         NATURAL JOIN artist
         NATURAL JOIN store__track
         NATURAL JOIN store
         NATURAL LEFT JOIN track__label
         NATURAL LEFT JOIN label
         NATURAL LEFT JOIN release__track
         NATURAL LEFT JOIN release
         NATURAL LEFT JOIN (user__track NATURAL JOIN logged_user)
 `)

      appendMatchFilters(query)

      query.append(sql` GROUP BY track_id, track_title, track_version `)

      sortColumns.forEach(([column]) => query.append(`, ${tx.escapeIdentifier(column)}`))
      appendTextFilter(query, filters)

      query.append(` ORDER BY `)
      sortColumns.forEach(([column, order]) =>
        query.append(tx.escapeIdentifier(column)).append(' ').append(order).append(' NULLS LAST, '),
      )
      query.append(sql` track_id DESC
        LIMIT ${limit} OFFSET ${offset})
        ORDER BY `)

      sortParameters.forEach(([column, order]) =>
        query.append(tx.escapeIdentifier(column)).append(' ').append(order).append(' NULLS LAST, '),
      )
      query.append(' track_id DESC')
    }

    return query
  }

  // The transactions are only used for escapeIdentifier; the page and the count run in parallel.
  const run = <T>(count: boolean) =>
    BPromise.using(pg.getTransaction(), (tx) => tx.queryRowsAsync<T>(buildQuery(tx, { count })))
  const [tracks, [{ total } = { total: 0 }]] = await Promise.all([run<Track>(false), run<{ total: number }>(true)])
  return { tracks, total, limit, offset }
}

export const getSortParameters = (sort: string): [string, 'ASC' | 'DESC'][] => {
  return sort
    .split(',')
    .map((s) => s.trim())
    .map((s): [string, 'ASC' | 'DESC'] => (s[0] === '-' ? [s.slice(1), 'DESC'] : [s, 'ASC']))
}
