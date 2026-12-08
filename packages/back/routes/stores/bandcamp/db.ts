import fomoplayerShared = require('fomoplayer_shared')
import BPromise = require('bluebird')
import sql, { type SQLStatement } from 'sql-template-strings'
import { ensureArtistExists, refreshTrackDetails } from '../../shared/db/store'
import type { StoreArtistPayload } from '../../shared/db/store'

const pg = fomoplayerShared.db.pg
const logger = fomoplayerShared.logger(__filename)

const STORE_URL = 'https://bandcamp.com'

export interface FollowEntityCandidate {
  type: 'artist' | 'label' | 'playlist'
  url: string
  id: string
  name: string
}

export interface PendingRefetch {
  id: number
  labelId: number | null
  artistId: number | null
  name: string
  type: 'label' | 'artist'
  releasesDone: number
}

export interface StoreArtistMapping {
  storeArtistId: number
  subdomain: string
  url: string
  name: string
}

export interface ArtistNameMismatch {
  storeArtistId: number
  artistId: number
  currentName: string
  subdomain: string
  url: string
  similarity: number | null
}

export interface StoreArtist {
  storeArtistId: number
  artistId: number
  subdomain: string
  url: string
  currentName: string
}

// A transformed track as `bandcampReleasesTransform` returns it: only the fields read here.
interface TransformedTrack {
  id: unknown // the Bandcamp track id, used as a SQL parameter
  artists: unknown[]
}

// Follow-search candidates drawn from artists/labels/playlists already in the
// database for Bandcamp, typed by what the DB knows rather than Bandcamp's
// unreliable is_label flag. An artist with an active mislabeled flag (it is
// really a label) is returned as a label, and vice versa, so corrected entities
// land in the right group even before they are converted. Result shape matches
// the store autocomplete: { type, url, id, name } where id is the Bandcamp
// store id (for playlists, the discover URL doubles as the store id).
export const searchFollowEntities = async (query: string | null | undefined) => {
  const trimmed = (query || '').trim()
  if (!trimmed) return []
  return pg.queryRowsAsync<FollowEntityCandidate>(
    // language=PostgreSQL
    sql`-- searchFollowEntities
SELECT type, url, id, name
FROM (
  SELECT (CASE WHEN ma.bandcamp_mislabeled_artist_id IS NOT NULL THEN 'label' ELSE 'artist' END)::TEXT AS type
       , sa.store__artist_url                                                                          AS url
       , sa.store__artist_store_id                                                                     AS id
       , a.artist_name                                                                                 AS name
  FROM
    artist a
    JOIN store__artist sa ON sa.artist_id = a.artist_id
    JOIN store s ON s.store_id = sa.store_id AND s.store_url = ${STORE_URL}
    LEFT JOIN bandcamp_mislabeled_artist ma
      ON ma.artist_id = a.artist_id AND ma.bandcamp_mislabeled_artist_status = 'new'
  WHERE sa.store__artist_url IS NOT NULL
    AND to_tsvector('simple', unaccent(a.artist_name)) @@ websearch_to_tsquery('simple', unaccent(${trimmed}))

  UNION ALL
  SELECT (CASE WHEN ml.bandcamp_mislabeled_label_id IS NOT NULL THEN 'artist' ELSE 'label' END)::TEXT
       , sl.store__label_url
       , sl.store__label_store_id
       , l.label_name
  FROM
    label l
    JOIN store__label sl ON sl.label_id = l.label_id
    JOIN store s ON s.store_id = sl.store_id AND s.store_url = ${STORE_URL}
    LEFT JOIN bandcamp_mislabeled_label ml
      ON ml.label_id = l.label_id AND ml.bandcamp_mislabeled_label_status = 'new'
  WHERE to_tsvector('simple', unaccent(l.label_name)) @@ websearch_to_tsquery('simple', unaccent(${trimmed}))

  UNION ALL
  SELECT 'playlist'
       , p.playlist_store_id
       , p.playlist_store_id
       , p.playlist_title
  FROM
    playlist p
    JOIN store_playlist_type spt ON spt.store_playlist_type_id = p.store_playlist_type_id
    JOIN store s ON s.store_id = spt.store_id AND s.store_url = ${STORE_URL}
  WHERE to_tsvector('simple', unaccent(p.playlist_title)) @@ websearch_to_tsquery('simple', unaccent(${trimmed}))
) results
ORDER BY LENGTH(name) ASC
LIMIT 100
`,
  )
}

export const queryAlbumUrl = (storeId: number, storeTrackId: string) =>
  pg
    .queryRowsAsync<{ store__release_url: string }>(
      // language=PostgreSQL
      sql`-- queryAlbumUrl
SELECT
  store__release_url
FROM
  store__release
  NATURAL JOIN release
  NATURAL JOIN release__track
  NATURAL JOIN store__track
WHERE
    store__track_store_id = ${storeTrackId}::TEXT
AND store_id = ${storeId}
    `,
    )
    .then(([{ store__release_url }]) => store__release_url)

export const queryTrackStoreId = (trackId: number) =>
  pg
    .queryRowsAsync<{ store__track_store_id: string }>(
      // language=PostgreSQL
      sql`-- queryTrackStoreId
SELECT
  store__track_store_id
FROM store__track
WHERE
  store__track_id = ${trackId}
`,
    )
    .then(([{ store__track_store_id }]) => store__track_store_id)

export const queryKnownReleaseUrls = async (storeId: number, urls: string[] | null | undefined): Promise<Set<string>> => {
  if (!urls || urls.length === 0) return new Set()
  const rows = await pg.queryRowsAsync<{ url: string }>(
    // language=PostgreSQL
    sql`-- queryKnownReleaseUrls
SELECT store__release_url AS url
FROM   store__release
WHERE  store_id            = ${storeId}
  AND  store__release_url  = ANY(${urls})
`,
  )
  return new Set(rows.map((r) => r.url))
}

// --- Label artist re-fetch queue ---------------------------------------------

// Queue (or re-queue) a label whose Bandcamp tracks should be re-attributed to
// their real artists. Re-queuing resets a previous done/error row to pending.
export const enqueueLabelArtistRefetch = async (labelId: number) =>
  pg.queryAsync(
    // language=PostgreSQL
    sql`-- enqueueLabelArtistRefetch
INSERT INTO bandcamp_label_artist_refetch (label_id)
VALUES (${labelId})
ON CONFLICT (label_id) DO UPDATE
  SET bandcamp_label_artist_refetch_status         = 'pending'
    , bandcamp_label_artist_refetch_added          = NOW()
    , bandcamp_label_artist_refetch_started        = NULL
    , bandcamp_label_artist_refetch_finished       = NULL
    , bandcamp_label_artist_refetch_error          = NULL
    , bandcamp_label_artist_refetch_releases_total = NULL
    , bandcamp_label_artist_refetch_releases_done  = 0
`,
  )

export const enqueueArtistTrackRefetch = async (artistId: number) =>
  pg.queryAsync(
    // language=PostgreSQL
    sql`-- enqueueArtistTrackRefetch
INSERT INTO bandcamp_label_artist_refetch (artist_id)
VALUES (${artistId})
ON CONFLICT (artist_id) DO UPDATE
  SET bandcamp_label_artist_refetch_status         = 'pending'
    , bandcamp_label_artist_refetch_added          = NOW()
    , bandcamp_label_artist_refetch_started        = NULL
    , bandcamp_label_artist_refetch_finished       = NULL
    , bandcamp_label_artist_refetch_error          = NULL
    , bandcamp_label_artist_refetch_releases_total = NULL
    , bandcamp_label_artist_refetch_releases_done  = 0
`,
  )

export const getPendingRefetches = async () =>
  pg.queryRowsAsync<PendingRefetch>(
    // language=PostgreSQL
    sql`-- getPendingRefetches
SELECT r.bandcamp_label_artist_refetch_id            AS id
     , r.label_id                                    AS "labelId"
     , r.artist_id                                   AS "artistId"
     , COALESCE(l.label_name, a.artist_name)         AS name
     , CASE WHEN r.label_id IS NOT NULL THEN 'label' ELSE 'artist' END AS type
     , r.bandcamp_label_artist_refetch_releases_done AS "releasesDone"
FROM
  bandcamp_label_artist_refetch r
  LEFT JOIN label l ON l.label_id = r.label_id
  LEFT JOIN artist a ON a.artist_id = r.artist_id
WHERE r.bandcamp_label_artist_refetch_status = 'pending'
ORDER BY r.bandcamp_label_artist_refetch_added ASC
`,
  )

export const markLabelArtistRefetchStarted = async (id: number, releasesTotal: number) =>
  pg.queryAsync(
    sql`-- markLabelArtistRefetchStarted
UPDATE bandcamp_label_artist_refetch
SET bandcamp_label_artist_refetch_started        = COALESCE(bandcamp_label_artist_refetch_started, NOW())
  , bandcamp_label_artist_refetch_releases_total = ${releasesTotal}
WHERE bandcamp_label_artist_refetch_id = ${id}`,
  )

export const setLabelArtistRefetchProgress = async (id: number, releasesDone: number) =>
  pg.queryAsync(
    sql`-- setLabelArtistRefetchProgress
UPDATE bandcamp_label_artist_refetch
SET bandcamp_label_artist_refetch_releases_done = ${releasesDone}
WHERE bandcamp_label_artist_refetch_id = ${id}`,
  )

export const markLabelArtistRefetchDone = async (id: number) =>
  pg.queryAsync(
    sql`-- markLabelArtistRefetchDone
UPDATE bandcamp_label_artist_refetch
SET bandcamp_label_artist_refetch_status   = 'done'
  , bandcamp_label_artist_refetch_finished = NOW()
  , bandcamp_label_artist_refetch_error    = NULL
WHERE bandcamp_label_artist_refetch_id = ${id}`,
  )

export const markLabelArtistRefetchError = async (id: number, message: string) =>
  pg.queryAsync(
    sql`-- markLabelArtistRefetchError
UPDATE bandcamp_label_artist_refetch
SET bandcamp_label_artist_refetch_status   = 'error'
  , bandcamp_label_artist_refetch_finished = NOW()
  , bandcamp_label_artist_refetch_error    = ${message}
WHERE bandcamp_label_artist_refetch_id = ${id}`,
  )

// Distinct Bandcamp release URLs backing a label's tracks, ordered so the
// re-fetch job can resume from where it stopped (e.g. after a rate limit).
export const queryLabelBandcampReleaseUrls = async (labelId: number) => {
  const rows = await pg.queryRowsAsync<{ url: string }>(
    // language=PostgreSQL
    sql`-- queryLabelBandcampReleaseUrls
SELECT DISTINCT sr.store__release_url AS url
FROM
  track__label tl
  JOIN release__track rt ON rt.track_id = tl.track_id
  JOIN store__release sr ON sr.release_id = rt.release_id
  JOIN store s ON s.store_id = sr.store_id AND s.store_url = ${STORE_URL}
WHERE tl.label_id = ${labelId}
  AND sr.store__release_url IS NOT NULL
ORDER BY url ASC
`,
  )
  return rows.map((r) => r.url)
}

// Distinct Bandcamp release URLs published on an artist's own subdomain. Uses
// the store page URL rather than current track credits, since the whole point
// is to repair tracks that are currently credited to the wrong artist.
export const queryArtistBandcampReleaseUrls = async (artistId: number) => {
  const rows = await pg.queryRowsAsync<{ url: string }>(
    // language=PostgreSQL
    sql`-- queryArtistBandcampReleaseUrls
SELECT DISTINCT sr.store__release_url AS url
FROM
  store__artist sa
  JOIN store s ON s.store_id = sa.store_id AND s.store_url = ${STORE_URL}
  JOIN store__release sr ON sr.store_id = sa.store_id
    AND sr.store__release_url LIKE sa.store__artist_url || '/%'
WHERE sa.artist_id = ${artistId}
  AND sa.store__artist_url IS NOT NULL
ORDER BY url ASC
`,
  )
  return rows.map((r) => r.url)
}

// --- Artist subdomain / name mismatch detection & repair --------------------

// All Bandcamp artist mappings (subdomain + linked artist name) that are not
// already dismissed, for the detection job to score by name/subdomain
// similarity.
export const getBandcampArtistMappings = async () =>
  pg.queryRowsAsync<StoreArtistMapping>(
    // language=PostgreSQL
    sql`-- getBandcampArtistMappings
SELECT sa.store__artist_id       AS "storeArtistId"
     , sa.store__artist_store_id AS subdomain
     , sa.store__artist_url      AS url
     , a.artist_name             AS name
FROM
  store__artist sa
  JOIN store s ON s.store_id = sa.store_id AND s.store_url = ${STORE_URL}
  JOIN artist a ON a.artist_id = sa.artist_id
WHERE sa.store__artist_url IS NOT NULL
  AND NOT EXISTS (SELECT 1
                  FROM bandcamp_artist_name_mismatch m
                  WHERE m.store__artist_id = sa.store__artist_id
                    AND m.bandcamp_artist_name_mismatch_status = 'ignored')
`,
  )

export const flagArtistNameMismatch = async ({
  storeArtistId,
  subdomain,
  currentName,
  similarity,
}: {
  storeArtistId: number
  subdomain: string
  currentName: string
  similarity: number
}) =>
  pg.queryAsync(
    // language=PostgreSQL
    sql`-- flagArtistNameMismatch
INSERT INTO bandcamp_artist_name_mismatch
  (store__artist_id, bandcamp_artist_name_mismatch_subdomain, bandcamp_artist_name_mismatch_current_name,
   bandcamp_artist_name_mismatch_similarity, bandcamp_artist_name_mismatch_checked_at)
VALUES (${storeArtistId}, ${subdomain}, ${currentName}, ${similarity}, NOW())
ON CONFLICT (store__artist_id) DO UPDATE
  SET bandcamp_artist_name_mismatch_subdomain    = EXCLUDED.bandcamp_artist_name_mismatch_subdomain
    , bandcamp_artist_name_mismatch_current_name = EXCLUDED.bandcamp_artist_name_mismatch_current_name
    , bandcamp_artist_name_mismatch_similarity   = EXCLUDED.bandcamp_artist_name_mismatch_similarity
    , bandcamp_artist_name_mismatch_checked_at   = NOW()
`,
  )

export const getArtistNameMismatches = async () =>
  pg.queryRowsAsync<ArtistNameMismatch>(
    // language=PostgreSQL
    sql`-- getArtistNameMismatches
SELECT m.store__artist_id                         AS "storeArtistId"
     , sa.artist_id                               AS "artistId"
     , a.artist_name                              AS "currentName"
     , m.bandcamp_artist_name_mismatch_subdomain  AS subdomain
     , sa.store__artist_url                       AS url
     , m.bandcamp_artist_name_mismatch_similarity AS similarity
FROM
  bandcamp_artist_name_mismatch m
  JOIN store__artist sa ON sa.store__artist_id = m.store__artist_id
  JOIN artist a ON a.artist_id = sa.artist_id
WHERE m.bandcamp_artist_name_mismatch_status = 'new'
ORDER BY m.bandcamp_artist_name_mismatch_similarity ASC NULLS FIRST
`,
  )

export const ignoreArtistNameMismatch = async (storeArtistId: number) =>
  pg.queryAsync(
    sql`-- ignoreArtistNameMismatch
UPDATE bandcamp_artist_name_mismatch
SET bandcamp_artist_name_mismatch_status = 'ignored'
WHERE store__artist_id = ${storeArtistId}`,
  )

export const clearArtistNameMismatch = async (storeArtistId: number) =>
  pg.queryAsync(
    sql`-- clearArtistNameMismatch
DELETE FROM bandcamp_artist_name_mismatch
WHERE store__artist_id = ${storeArtistId}
  AND bandcamp_artist_name_mismatch_status = 'new'`,
  )

const STORE_ARTIST_SELECT = (where: SQLStatement) =>
  sql`-- store__artist lookup
SELECT sa.store__artist_id       AS "storeArtistId"
     , sa.artist_id              AS "artistId"
     , sa.store__artist_store_id AS subdomain
     , sa.store__artist_url      AS url
     , a.artist_name             AS "currentName"
FROM
  store__artist sa
  JOIN store s ON s.store_id = sa.store_id AND s.store_url = ${STORE_URL}
  JOIN artist a ON a.artist_id = sa.artist_id
WHERE `.append(where)

export const getStoreArtistById = async (storeArtistId: number) => {
  const [row] = await pg.queryRowsAsync<StoreArtist>(STORE_ARTIST_SELECT(sql`sa.store__artist_id = ${storeArtistId}`))
  return row || null
}

export const getStoreArtistByUrl = async (url: string) => {
  const [row] = await pg.queryRowsAsync<StoreArtist>(
    STORE_ARTIST_SELECT(sql`TRIM(TRAILING '/' FROM sa.store__artist_url) = TRIM(TRAILING '/' FROM ${url})`),
  )
  return row || null
}

export const getBandcampStoreArtistsForArtist = async (artistId: number) =>
  pg.queryRowsAsync<StoreArtist>(STORE_ARTIST_SELECT(sql`sa.artist_id = ${artistId}`))

// Replace each transformed track's artist credits with the freshly extracted
// ones, matched to the database by Bandcamp store track id. When a labelId is
// given (label re-fetch) the label credit is re-affirmed; for artist re-fetches
// the labels are left untouched. Returns the number of tracks updated.
export const reattributeTracksArtists = async (tracks: TransformedTrack[], labelId: number | null = null) => {
  let updated = 0
  // Per-track before/after image so a re-attribution can be audited and, if
  // needed, reverted: which credits were removed, which were added, and whether
  // the label credit was newly attached.
  const audit: unknown[] = []
  await BPromise.using(pg.getTransaction(), async (tx) => {
    const updatedTrackIds: number[] = []
    for (const track of tracks) {
      const [row] = await tx.queryRowsAsync<{ trackId: number }>(
        // language=PostgreSQL
        sql`-- reattributeTracksArtists find track
SELECT track_id AS "trackId"
FROM
  store__track
  NATURAL JOIN store
WHERE store__track_store_id = ${track.id}
  AND store_url = ${STORE_URL}`,
      )
      if (!row) continue
      const trackId = row.trackId

      const artists: Awaited<ReturnType<typeof ensureArtistExists>>[] = []
      for (const artist of track.artists) {
        // transforms produce store artist payloads
        artists.push(await ensureArtistExists(tx, STORE_URL, artist as StoreArtistPayload, null))
      }
      if (artists.length === 0) continue

      const removedCredits = await tx.queryRowsAsync<{ artistId: number; role: string }>(
        // language=PostgreSQL
        sql`-- reattributeTracksArtists credits before
SELECT artist_id AS "artistId", track__artist_role AS role
FROM track__artist WHERE track_id = ${trackId}`,
      )

      await tx.queryAsync(sql`DELETE FROM track__artist WHERE track_id = ${trackId}`)
      for (const { id, role } of artists) {
        await tx.queryAsync(
          // language=PostgreSQL
          sql`-- reattributeTracksArtists add artist
INSERT INTO track__artist (track_id, artist_id, track__artist_role)
VALUES (${trackId}, ${id}, ${role})
ON CONFLICT ON CONSTRAINT track__artist_track_id_artist_id_track__artist_role_key DO NOTHING`,
        )
      }
      let labelCreditAdded = false
      if (labelId) {
        const added = await tx.queryRowsAsync<{ track_id: number }>(
          // language=PostgreSQL
          sql`-- reattributeTracksArtists ensure label
INSERT INTO track__label (track_id, label_id)
VALUES (${trackId}, ${labelId})
ON CONFLICT ON CONSTRAINT track__label_track_id_label_id_key DO NOTHING
RETURNING track_id`,
        )
        labelCreditAdded = added.length > 0
      }
      audit.push({
        trackId,
        storeTrackId: track.id,
        removedCredits,
        addedCredits: artists.map(({ id, role }) => ({ artistId: id, role })),
        labelCreditAdded,
      })
      updatedTrackIds.push(trackId)
      updated++
    }
    await refreshTrackDetails(tx, updatedTrackIds)
  })
  if (updated > 0) {
    logger.info(`reattributeTracksArtists: re-credited ${updated} track(s)`, {
      operation: 'reattributeTracksArtists',
      labelId,
      trackCount: updated,
      tracks: audit,
    })
  }
  return updated
}
