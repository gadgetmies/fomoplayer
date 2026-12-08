import fomoplayerShared = require('fomoplayer_shared')
import sql, { type SQLStatement } from 'sql-template-strings'
import R = require('ramda')
import BPromise = require('bluebird')
import type { Connection as Tx } from 'pg-using-bluebird'
import type {
  ArtistFollow,
  ArtistIgnore,
  ArtistOnLabelIgnore,
  FollowSuggestion,
  LabelFollow,
  LabelIgnore,
  NotificationAudioSample,
  PlaylistFollow,
  ScoreWeight,
  SearchNotification,
  StoreAuthorization,
  UserListTrack,
  UserSettings,
  UserTrackListName,
} from 'fomoplayer_shared/types'

// The follow types of the API: the follows of one kind are stored in their own table.
export interface NotificationAudioSampleWithoutWaveform {
  id: number
  userId: number
  bucketName: string
  objectKey: string
  fileType: string
  filename: string
}

export type FollowType = 'artists' | 'labels' | 'playlists'

const pg = fomoplayerShared.db.pg
const logger = fomoplayerShared.logger(__filename)

export const addPurchasedTracksToUsers = async (userIds: number[], items: Array<{ trackId: number; purchased?: unknown }> | null | undefined) => {
  if (!items || items.length === 0) return

  const withDate = items.filter((i) => i.purchased)
  const withoutDate = items.filter((i) => !i.purchased)

  if (withoutDate.length > 0) {
    await pg.queryAsync(
      // language=PostgreSQL
      sql`-- addPurchasedTracksToUsers (no date)
INSERT INTO track__cart (cart_id, track_id)
SELECT cart_id, track_id
FROM cart, unnest(${withoutDate.map((i) => i.trackId)} :: BIGINT[]) AS tracks(track_id)
WHERE meta_account_user_id = ANY(${userIds}) AND cart_is_purchased
ON CONFLICT DO NOTHING
`,
    )
  }

  if (withDate.length > 0) {
    const payload = withDate.map((i) => ({ track_id: i.trackId, purchased: i.purchased }))
    await pg.queryAsync(
      // language=PostgreSQL
      sql`-- addPurchasedTracksToUsers (with date)
-- DISTINCT ON (cart_id, track_id) is required: the same track_id can appear
-- multiple times in the payload (a track resolves to multiple store__track URLs,
-- so queryStoredTracksForUrls returns it once per URL). Without deduplication the
-- cross join with cart produces duplicate (cart_id, track_id) tuples and
-- ON CONFLICT DO UPDATE fails with "command cannot affect row a second time".
-- Ordering by purchased keeps the earliest purchase timestamp per track.
INSERT INTO track__cart (cart_id, track_id, track__cart_added)
SELECT DISTINCT ON (cart_id, t.track_id) cart_id, t.track_id, t.purchased
FROM cart,
     jsonb_to_recordset(${JSON.stringify(payload)} :: JSONB)
       AS t(track_id BIGINT, purchased TIMESTAMPTZ)
WHERE meta_account_user_id = ANY(${userIds}) AND cart_is_purchased
ORDER BY cart_id, t.track_id, t.purchased
ON CONFLICT ON CONSTRAINT track__cart_cart_id_track_id_key
DO UPDATE SET track__cart_added = EXCLUDED.track__cart_added
`,
    )
  }

  const heardPayload = items.map((i) => ({ track_id: i.trackId, purchased: i.purchased || null }))
  await pg.queryAsync(
    // language=PostgreSQL
    sql`-- addPurchasedTracksToUsers (mark heard)
UPDATE user__track
SET user__track_heard = COALESCE(t.purchased, NOW())
FROM jsonb_to_recordset(${JSON.stringify(heardPayload)} :: JSONB)
       AS t(track_id BIGINT, purchased TIMESTAMPTZ)
WHERE user__track.track_id = t.track_id
  AND user__track.meta_account_user_id = ANY(${userIds})
  AND user__track.user__track_heard IS NULL
`,
  )
}

const composableSql = (parts: TemplateStringsArray, ...args: unknown[]) => {
  try {
    return parts.reduce(
      (query, part, i) => {
        return query.append(part).append(args[i] === undefined ? '' : (args[i] as string | SQLStatement))
      },
      sql``,
    )
  } catch (e) {
    console.error(e)
    throw e
  }
}

export const addPurchasedStoreTrackToUser = async (tx: Tx, userId: number, storeTrack: { id: string | number; purchased?: unknown }) => {
  await tx.queryAsync(
    // language=PostgreSQL
    sql`-- addPurchasedStoreTrackToUser
INSERT INTO track__cart
    (cart_id, track_id, track__cart_added)
SELECT cart_id,
       track_id
        ,
       ${storeTrack.purchased}
FROM cart,
     store__track
WHERE store__track_store_id = ${storeTrack.id}
  AND meta_account_user_id = ${userId}
  AND cart_is_purchased
ON CONFLICT
    ON CONSTRAINT track__cart_cart_id_track_id_key
    DO UPDATE SET track__cart_added = ${storeTrack.purchased}
`,
  )

  await tx.queryAsync(
    // language=PostgreSQL
    sql`-- addPurchasedStoreTrackToUser (mark heard)
UPDATE user__track
SET user__track_heard = COALESCE(${storeTrack.purchased} :: TIMESTAMPTZ, NOW())
FROM store__track
WHERE user__track.track_id = store__track.track_id
  AND store__track.store__track_store_id = ${storeTrack.id}
  AND user__track.meta_account_user_id = ${userId}
  AND user__track.user__track_heard IS NULL
`,
  )
}

export const queryStoreArtistIds = async (tx: Tx, artistId: number) => {
  return (
    await tx.queryRowsAsync<{ id: number }>(
      // language=PostgreSQL
      sql`-- queryStoreArtistIds
SELECT store__artist_id AS "id"
FROM store__artist
WHERE artist_id = ${artistId}
`,
    )
  ).map(({ id }) => id)
}

export const addStoreArtistWatch = async (tx: Tx, userId: number, storeArtistId: number) => {
  if (!storeArtistId) {
    logger.error('storeArtistId not provided for addStoreArtistWatch')
    throw new Error('Error in adding follow')
  }

  await tx.queryAsync(
    // language=PostgreSQL
    sql`-- addArtistWatch INSERT INTO store__artist_watch
INSERT INTO store__artist_watch (store__artist_id)
VALUES (${storeArtistId})
ON CONFLICT DO NOTHING
  `,
  )

  await tx.queryAsync(
    // language=PostgreSQL
    sql`-- addArtistWatch INSERT INTO store__artist_watch__user
INSERT INTO store__artist_watch__user
    (store__artist_watch_id, meta_account_user_id)
SELECT store__artist_watch_id
     , ${userId}
FROM store__artist_watch
WHERE store__artist_id = ${storeArtistId}
ON CONFLICT DO NOTHING
  `,
  )

  const res = await tx.queryRowsAsync<{ followId: number }>(
    // language=PostgreSQL
    sql`-- addArtistWatch SELECT store__artist_watch_id
SELECT store__artist_watch_id AS "followId"
FROM store__artist_watch
         NATURAL JOIN store__artist_watch__user
WHERE meta_account_user_id = ${userId}
  AND store__artist_id = ${storeArtistId}`,
  )

  return res[0].followId
}

export const queryStoreLabelIds = async (tx: Tx, labelId: number) => {
  return (
    await tx.queryRowsAsync<{ id: number }>(
      // language=PostgreSQL
      sql`-- queryStoreLabelIds
SELECT store__label_id AS id FROM store__label WHERE label_id = ${labelId} 
`,
    )
  ).map(({ id }) => id)
}

export const addStoreLabelWatch = async (tx: Tx, userId: number, storeLabelId: number) => {
  await tx.queryAsync(
    // language=PostgreSQL
    sql`-- addLabelWatch INSERT INTO store__label_watch
INSERT INTO store__label_watch
    (store__label_id)
VALUES (${storeLabelId})
ON CONFLICT DO NOTHING
`,
  )

  await tx.queryRowsAsync(
    // language=PostgreSQL
    sql`-- addLabelWatch INSERT INTO store__label_watch__user
INSERT INTO store__label_watch__user
    (store__label_watch_id, meta_account_user_id)
SELECT store__label_watch_id
     , ${userId}
FROM store__label_watch
WHERE store__label_id = ${storeLabelId}
ON CONFLICT DO NOTHING
`,
  )

  return (
    await tx.queryRowsAsync<{ followId: number }>(
      // language=PostgreSQL
      sql`-- addLabelWatch SELECT store__label_watch_id
SELECT store__label_watch_id AS "followId"
FROM store__label_watch
         NATURAL JOIN store__label_watch__user
WHERE meta_account_user_id = ${userId}
  AND store__label_id = ${storeLabelId}`,
    )
  )[0].followId
}

export const deleteArtistWatchesFromUser = async (storeUrl: string, user: { id: number }) => {
  // language=PostgreSQL
  await pg.queryAsync(
    sql`--deleteArtistWatchesFromUser
DELETE
FROM store__artist_watch__user
WHERE
    meta_account_user_id = ${user.id}
AND store__artist_watch_id IN
    (SELECT
       store__artist_watch_id
     FROM
       store__artist_watch
       NATURAL JOIN store__artist
       NATURAL JOIN store
     WHERE
       store_url = ${storeUrl})
    `,
  )
}

// TODO: does this leave empty rows in store__artist_watch? Is that an issue?
export const deleteArtistWatchFromUser = async (userId: number, storeArtistId: number | string) => {
  // language=PostgreSQL
  await pg.queryAsync(
    sql`-- deleteArtistWatchFromUser
DELETE
FROM store__artist_watch__user
WHERE
    meta_account_user_id = ${userId}
AND store__artist_watch_id IN
    (SELECT
       store__artist_watch_id
     FROM
       store__artist_watch
     WHERE
       store__artist_id = ${storeArtistId})
`,
  )
}

export const deleteLabelWatchesFromUser = async (storeUrl: string, user: { id: number }) => {
  // language=PostgreSQL
  await pg.queryAsync(
    sql`-- deleteLabelWatchesFromUser
DELETE
FROM store__label_watch__user
WHERE
    meta_account_user_id = ${user.id}
AND store__label_watch_id IN
    (SELECT
       store__label_watch_id
     FROM
       store__label_watch
       NATURAL JOIN store__label
       NATURAL JOIN store
     WHERE
       store_url = ${storeUrl})
`,
  )
}

export const deleteLabelWatchFromUser = async (userId: number, storeLabelId: number | string) => {
  // language=PostgreSQL
  await pg.queryAsync(
    sql`-- deleteLabelWatchFromUser
DELETE
FROM store__label_watch__user
WHERE
    meta_account_user_id = ${userId}
AND store__label_watch_id IN
    (SELECT
       store__label_watch_id
     FROM
       store__label_watch
       NATURAL JOIN store__label
       NATURAL JOIN store
     WHERE
       store__label_id = ${storeLabelId})
`,
  )
}

export const queryUserArtistFollows = async (userId: number, stores: string[] | null | undefined = undefined) => {
  return pg.queryRowsAsync<ArtistFollow>(
    // language=PostgreSQL
    sql`-- queryUserArtistFollows
WITH distinct_store_artists AS (
    SELECT DISTINCT artist_id
                  , artist_name
                  , store__artist_id
                  , store__artist_url
                  , store_name
                  , store_id
                  , store__artist_watch__user_id
                  , store__artist_watch__user_starred
    FROM artist
             NATURAL JOIN store__artist
             NATURAL JOIN store__artist_watch
             NATURAL JOIN store__artist_watch__user
             NATURAL JOIN store
    WHERE meta_account_user_id = ${userId}
      AND (store_name <> 'Bandcamp' OR store__artist_url IS NOT NULL)
      AND (${stores}::TEXT IS NULL OR LOWER(store_name) = ANY(${stores}))
)
SELECT artist_name                                           AS name
     , artist_id                                             AS id
     , store__artist_id                                      AS "storeArtistId"
     , store__artist_url                                     AS url
     , json_build_object(
         'name', store_name, 
         'id', store_id, 
         'starred', store__artist_watch__user_starred,
         'watchId', store__artist_watch__user_id
     ) AS store
FROM distinct_store_artists
ORDER BY 1, store_name
`,
  )
}

export const queryUserLabelFollows = async (userId: number, stores: string[] | null | undefined = undefined) => {
  return pg.queryRowsAsync<LabelFollow>(
    // language=PostgreSQL
    sql`-- queryUserLabelFollows
WITH distinct_store_labels AS (
    SELECT DISTINCT label_name
                  , label_id
                  , store__label_id
                  , store__label_url
                  , store_name
                  , store_id
                  , store__label_watch__user_id
                  , store__label_watch__user_starred
    FROM label
             NATURAL JOIN store__label
             NATURAL JOIN store__label_watch
             NATURAL JOIN store__label_watch__user
             NATURAL JOIN store
    WHERE meta_account_user_id = ${userId} AND
          (${stores}::TEXT IS NULL OR LOWER(store_name) = ANY(${stores}))
)
SELECT label_name                                            AS name
     , label_id                                              AS id
     , store__label_id                                       AS "storeLabelId"
     , store__label_url                                      AS url
     , json_build_object(
         'name', store_name, 
         'id', store_id,
         'starred', store__label_watch__user_starred,
         'watchId', store__label_watch__user_id
     ) AS store
FROM distinct_store_labels
ORDER BY 1, store_name
`,
  )
}

// Suggest artists to follow based on the tracks the user has purchased (the
// tracks in their purchased cart). An artist is suggested when it authored at
// least one purchased track, the user does not already follow it on any store,
// and the user has not dismissed the suggestion. The count is the number of
// distinct purchased tracks by the artist; a representative store URL is picked
// so the suggestion can be followed with the existing follow-by-url flow.
export const queryArtistFollowSuggestions = async (userId: number, stores: string[] | null | undefined = undefined) => {
  return pg.queryRowsAsync<FollowSuggestion>(
    // language=PostgreSQL
    sql`-- queryArtistFollowSuggestions
WITH purchased_artist_counts AS (
    SELECT artist_id
         , COUNT(DISTINCT track_id) AS count
    FROM cart
             NATURAL JOIN track__cart
             NATURAL JOIN track__artist
    WHERE meta_account_user_id = ${userId}
      AND cart_is_purchased
      AND track__artist_role = 'author'
    GROUP BY artist_id
)
SELECT id
     , name
     , url
     , "storeName"
     , count
FROM (
    SELECT DISTINCT ON (purchased_artist_counts.artist_id)
           purchased_artist_counts.artist_id AS id
         , artist_name                       AS name
         , store__artist_url                 AS url
         , store_name                        AS "storeName"
         , purchased_artist_counts.count :: INT AS count
    FROM purchased_artist_counts
             NATURAL JOIN artist
             NATURAL JOIN store__artist
             NATURAL JOIN store
    WHERE store__artist_url IS NOT NULL
      AND (${stores}::TEXT IS NULL OR LOWER(store_name) = ANY (${stores}))
      AND NOT EXISTS (
            SELECT 1
            FROM store__artist_watch
                     NATURAL JOIN store__artist_watch__user
                     NATURAL JOIN store__artist AS followed_store__artist
            WHERE followed_store__artist.artist_id = purchased_artist_counts.artist_id
              AND meta_account_user_id = ${userId}
        )
      AND NOT EXISTS (
            SELECT 1
            FROM user__artist_follow_suggestion_ignore
            WHERE artist_id = purchased_artist_counts.artist_id
              AND meta_account_user_id = ${userId}
        )
    ORDER BY purchased_artist_counts.artist_id, store_name
) suggestions
ORDER BY count DESC, name
LIMIT 24
`,
  )
}

// Label equivalent of queryArtistFollowSuggestions.
export const queryLabelFollowSuggestions = async (userId: number, stores: string[] | null | undefined = undefined) => {
  return pg.queryRowsAsync<FollowSuggestion>(
    // language=PostgreSQL
    sql`-- queryLabelFollowSuggestions
WITH purchased_label_counts AS (
    SELECT label_id
         , COUNT(DISTINCT track_id) AS count
    FROM cart
             NATURAL JOIN track__cart
             NATURAL JOIN track__label
    WHERE meta_account_user_id = ${userId}
      AND cart_is_purchased
    GROUP BY label_id
)
SELECT id
     , name
     , url
     , "storeName"
     , count
FROM (
    SELECT DISTINCT ON (purchased_label_counts.label_id)
           purchased_label_counts.label_id AS id
         , label_name                      AS name
         , store__label_url                AS url
         , store_name                      AS "storeName"
         , purchased_label_counts.count :: INT AS count
    FROM purchased_label_counts
             NATURAL JOIN label
             NATURAL JOIN store__label
             NATURAL JOIN store
    WHERE store__label_url IS NOT NULL
      AND (${stores}::TEXT IS NULL OR LOWER(store_name) = ANY (${stores}))
      AND NOT EXISTS (
            SELECT 1
            FROM store__label_watch
                     NATURAL JOIN store__label_watch__user
                     NATURAL JOIN store__label AS followed_store__label
            WHERE followed_store__label.label_id = purchased_label_counts.label_id
              AND meta_account_user_id = ${userId}
        )
      AND NOT EXISTS (
            SELECT 1
            FROM user__label_follow_suggestion_ignore
            WHERE label_id = purchased_label_counts.label_id
              AND meta_account_user_id = ${userId}
        )
    ORDER BY purchased_label_counts.label_id, store_name
) suggestions
ORDER BY count DESC, name
LIMIT 24
`,
  )
}

export const addArtistFollowSuggestionIgnore = async (userId: number, artistId: number | string) => {
  return pg.queryAsync(
    // language=PostgreSQL
    sql`-- addArtistFollowSuggestionIgnore
INSERT INTO user__artist_follow_suggestion_ignore (meta_account_user_id, artist_id)
VALUES (${userId}, ${artistId})
ON CONFLICT (artist_id, meta_account_user_id) DO NOTHING
`,
  )
}

export const addLabelFollowSuggestionIgnore = async (userId: number, labelId: number | string) => {
  return pg.queryAsync(
    // language=PostgreSQL
    sql`-- addLabelFollowSuggestionIgnore
INSERT INTO user__label_follow_suggestion_ignore (meta_account_user_id, label_id)
VALUES (${userId}, ${labelId})
ON CONFLICT (label_id, meta_account_user_id) DO NOTHING
`,
  )
}

export const deleteArtistFollowSuggestionIgnore = async (userId: number, artistId: number | string) => {
  return pg.queryAsync(
    // language=PostgreSQL
    sql`-- deleteArtistFollowSuggestionIgnore
DELETE FROM user__artist_follow_suggestion_ignore
WHERE meta_account_user_id = ${userId} AND artist_id = ${artistId}
`,
  )
}

export const deleteLabelFollowSuggestionIgnore = async (userId: number, labelId: number | string) => {
  return pg.queryAsync(
    // language=PostgreSQL
    sql`-- deleteLabelFollowSuggestionIgnore
DELETE FROM user__label_follow_suggestion_ignore
WHERE meta_account_user_id = ${userId} AND label_id = ${labelId}
`,
  )
}

export const queryUserPlaylistFollows = async (userId: number, stores: string[] | null | undefined = undefined) => {
  return pg.queryRowsAsync<PlaylistFollow>(
    // language=PostgreSQL
    sql`-- queryUserPlaylistFollows
SELECT
  concat_ws(': ', store_playlist_type_label, playlist_title) AS title
, playlist_id                                                AS id
, store_name                                                 AS "storeName"
, playlist_store_id                                          AS "playlistStoreId"
, store_id                                                   AS "storeId"
FROM
  playlist
  NATURAL JOIN user__playlist_watch
  NATURAL JOIN store_playlist_type
  NATURAL JOIN store
WHERE
  meta_account_user_id = ${userId} AND
  (${stores}::TEXT IS NULL OR LOWER(store_name) = ANY(${stores}))
ORDER BY
  1
`,
  )
}

export const queryUserArtistOnLabelIgnores = async (userId: number, stores: string[] | null | undefined = undefined) => {
  return pg.queryRowsAsync<ArtistOnLabelIgnore>(
    // language=PostgreSQL
    sql`-- queryArtistOnLabelIgnores
SELECT
  json_build_object('id', artist_id, 'name', artist_name)
    AS artist
, json_build_object('id', label_id, 'name', label_name)
    AS label
FROM
  user__artist__label_ignore
  NATURAL JOIN artist
  NATURAL JOIN label
  NATURAL JOIN store__artist
  NATURAL JOIN store
WHERE
  meta_account_user_id = ${userId} AND
  (${stores}::TEXT IS NULL OR LOWER(store_name) = ANY(${stores}))
`,
  )
}

export const queryUserLabelIgnores = async (userId: number, stores: string[] | null | undefined = undefined) => {
  return pg.queryRowsAsync<LabelIgnore>(
    // language=PostgreSQL
    sql`-- queryLabelIgnores
SELECT
  label_id        AS id
, label_name      AS name
FROM
  user__label_ignore
  NATURAL JOIN label
  NATURAL JOIN store__label
  NATURAL JOIN store 
WHERE
  meta_account_user_id = ${userId} AND
  (${stores}::TEXT IS NULL OR LOWER(store_name) = ANY(${stores}))
`,
  )
}

export const queryUserArtistIgnores = async (userId: number, stores: string[] | null | undefined = undefined) => {
  return pg.queryRowsAsync<ArtistIgnore>(
    // language=PostgreSQL
    sql`-- queryArtistIgnores
SELECT
  artist_id   AS id
, artist_name AS name
FROM
  user__artist_ignore
  NATURAL JOIN artist
  NATURAL JOIN store__artist
  NATURAL JOIN store
WHERE
  meta_account_user_id = ${userId} AND
  (${stores}::TEXT IS NULL OR LOWER(store_name) = ANY(${stores}))
`,
  )
}

export const deleteArtistOnLabelIgnoreFromUser = async (userId: number, { artistId, labelId }: { artistId: number; labelId: number }) => {
  return pg.queryAsync(
    // language=PostgreSQL
    sql`-- deleteArtistOnLabelIgnoreFromUser
DELETE
FROM user__artist__label_ignore
WHERE
    meta_account_user_id = ${userId}
AND artist_id = ${artistId}
AND label_id = ${labelId}
`,
  )
}
export const deleteLabelIgnoreFromUser = async (userId: number, labelId: number | string) => {
  return pg.queryAsync(
    // language=PostgreSQL
    sql`-- deleteLabelIgnoreFromUser
DELETE
FROM user__label_ignore
WHERE
    meta_account_user_id = ${userId}
AND label_id = ${labelId}
`,
  )
}
export const deleteArtistIgnoreFromUser = async (userId: number, artistId: number | string) => {
  return pg.queryAsync(
    // language=PostgreSQL
    sql`--deleteArtistIgnoreFromUser
DELETE
FROM user__artist_ignore
WHERE
    meta_account_user_id = ${userId}
AND artist_id = ${artistId}
`,
  )
}

export const USER_TRACK_LISTS = ['new', 'heard', 'recentlyAdded'] as const

/**
 * The user's track lists: new (by score), heard (most recently heard first) and recentlyAdded, each as one page:
 * `{ lists: { <list>: { tracks, page: { offset, limit, total } } }, meta: { totalTracks, notHeardBefore } }`.
 * A list with a limit of 0 is not read (its tracks are empty; the total is still counted). `totalTracks` is the number
 * of the user's tracks in the selected stores, each track counted once.
 */
// The row `queryUserTracks` reads: the lists as JSON, the totals of each list and the meta fields.
interface UserTracksRow {
  tracks: Record<UserTrackListName, UserListTrack[]>
  newTotal: number
  heardTotal: number
  recentlyAddedTotal: number
  totalTracks: number
  notHeardBefore: Date
}

export const queryUserTracks = async (
  userId: number,
  {
    stores = undefined,
    limits = { new: 20, heard: 20, recentlyAdded: 20 },
    offsets = { new: 0, heard: 0, recentlyAdded: 0 },
    notHeardBefore = undefined,
  }: {
    stores?: string[] | null
    limits?: Record<UserTrackListName, number>
    offsets?: Record<UserTrackListName, number>
    notHeardBefore?: string | Date
  } = {},
) => {
  // language=PostgreSQL
  const sort = sql`ORDER BY artists_starred + label_starred :: int DESC NULLS LAST, score DESC NULLS LAST`

  const res = await BPromise.using(pg.getTransaction(), async (tx) => {
    // language=PostgreSQL
    return tx
      .queryRowsAsync<UserTracksRow>(
        composableSql`-- queryUserTracks
WITH
   stores AS (
    SELECT store_id, 
           store_name 
    FROM store
    WHERE (${sql`${stores}`} :: TEXT IS NULL OR LOWER(store_name) = ANY(${sql`${stores}`}))
  )
  , user_purchased_tracks AS (
    SELECT
        track_id
    FROM
        track__cart
            NATURAL JOIN cart
    WHERE
        meta_account_user_id = ${sql`${userId}`}
    AND cart_is_purchased
)
  , user_track_carts AS (
    SELECT
        track_id
      , JSON_AGG(JSON_BUILD_OBJECT('uuid', cart_uuid)) AS carts
    FROM
        track__cart
            NATURAL JOIN cart
    WHERE
        meta_account_user_id = ${sql`${userId}`}
    AND cart_deleted IS NULL
    GROUP BY track_id
)
  , user_store_tracks AS MATERIALIZED (
    -- The user's tracks that are available in at least one of the selected stores, one row per track.
    -- Every list and total below is derived from this, so store__track is only read once (through the
    -- covering idx_store__track_track_id_store_id index).
    -- The list conditions are computed here as booleans: a materialized CTE has no column statistics, so
    -- filtering it with IS NULL conditions made the planner expect ~1 new track and pick nested loops for
    -- the scoring joins.
    SELECT
        track_id
      , user__track_heard
      , track_added
      , (user__track_heard IS NULL OR (${sql`${notHeardBefore}`}::TIMESTAMP IS NOT NULL AND user__track_heard > ${sql`${notHeardBefore}`}::TIMESTAMP)) AS is_unheard
      , (user__track_heard IS NULL OR (${sql`${notHeardBefore}`}::TIMESTAMP IS NOT NULL AND user__track_heard > ${sql`${notHeardBefore}`}::TIMESTAMP))
        AND user__track_ignored IS NULL
        AND track_id NOT IN (SELECT track_id FROM user_purchased_tracks) AS is_new
    FROM
        user__track
            NATURAL JOIN track
    WHERE
        meta_account_user_id = ${sql`${userId}`}
    AND EXISTS (SELECT 1 FROM store__track NATURAL JOIN stores WHERE store__track.track_id = user__track.track_id)
)
  , user_tracks_meta AS (
    SELECT
        COUNT(*) AS total
      , COUNT(*) FILTER (WHERE user__track_heard IS NOT NULL) AS heard_total
      , COUNT(*) FILTER (WHERE is_unheard) AS recent_total
    FROM
        user_store_tracks
  )
  , new_tracks AS (
    SELECT
        track_id
      , NULL AS user__track_heard
      , track_added
    FROM
        user_store_tracks
    WHERE
        is_new
    ORDER BY track_added DESC
)
  , tracks_to_score AS (
    SELECT track_id
    FROM new_tracks
    LIMIT 1000
)
  , label_scores AS (
    SELECT
        track_id
      , SUM(COALESCE(user_label_scores_score, 0)) AS label_score
    FROM
        tracks_to_score
            NATURAL LEFT JOIN track__label
            NATURAL LEFT JOIN user_label_scores
    GROUP BY 1
)
  , label_follow_scores AS (
    SELECT
        track_id
      , COALESCE(BOOL_OR(store__label_watch__user_starred), FALSE) AS label_starred   
      , CASE WHEN BOOL_OR(meta_account_user_id IS NOT NULL) THEN 1 ELSE 0 END AS label_follow_score
    FROM
        tracks_to_score
            NATURAL LEFT JOIN track__label
            NATURAL LEFT JOIN store__label
            NATURAL LEFT JOIN store__label_watch
            NATURAL LEFT JOIN (
                SELECT * FROM store__label_watch__user WHERE meta_account_user_id = ${sql`${userId}`}
            ) AS user_label_watch
    GROUP BY 1
)
  , artist_scores AS (
    SELECT
        track_id
      , SUM(COALESCE(user_artist_scores_score, 0)) AS artist_score
    FROM
        tracks_to_score
            NATURAL JOIN track__artist
            NATURAL LEFT JOIN user_artist_scores
    GROUP BY 1
)
  , artist_follow_scores AS (
    WITH
        follows AS (
            SELECT DISTINCT ON (track_id, artist_id)
                track_id
              , COALESCE(BOOL_OR(store__artist_watch__user_starred), FALSE) AS artist_starred
              , CASE WHEN BOOL_OR(meta_account_user_id IS NOT NULL) THEN 1 ELSE 0 END AS score
            FROM
                tracks_to_score
                    NATURAL JOIN track__artist
                    NATURAL JOIN store__artist
                    NATURAL LEFT JOIN store__artist_watch
                    NATURAL LEFT JOIN (
                        SELECT * FROM store__artist_watch__user WHERE meta_account_user_id = ${sql`${userId}`}
                    ) AS user_artist_watch
            GROUP BY 1, artist_id
        )
    SELECT
        track_id
      , SUM(score) AS artist_follow_score
      , SUM(COALESCE(artist_starred :: int, 0)) AS artists_starred
    FROM
        follows
    GROUP BY 1
)
  , followed_artists AS (
    -- Artists the user follows or has starred, with a per-artist weight that
    -- counts starred artists double. Shared by the collaboration and label
    -- affinity rewards below so their followed/starred set stays consistent.
    SELECT
        artist_id
      , MAX(CASE WHEN store__artist_watch__user_starred THEN 2 ELSE 1 END) AS follow_weight
    FROM
        store__artist_watch__user
            NATURAL JOIN store__artist_watch
            NATURAL JOIN store__artist
    WHERE
        meta_account_user_id = ${sql`${userId}`}
    GROUP BY artist_id
)
  , collaboration_artist_strength AS (
    -- For every artist that has collaborated with a followed/starred artist,
    -- accumulate the precomputed collaboration strength weighted by how the
    -- collaborated-with artist is followed (starred counts double). Followed
    -- artists themselves are excluded here because they are already rewarded
    -- through the artist_follow score.
    SELECT
        artist_collaboration.collaborator_artist_id AS artist_id
      , SUM(artist_collaboration.collaboration_strength * followed_artists.follow_weight) AS strength
    FROM
        followed_artists
            JOIN artist_collaboration ON artist_collaboration.artist_id = followed_artists.artist_id
    WHERE
        artist_collaboration.collaborator_artist_id NOT IN (SELECT artist_id FROM followed_artists)
    GROUP BY 1
)
  , collaboration_scores AS (
    SELECT
        track_id
      , SUM(collaboration_artist_strength.strength) AS collaboration_score
    FROM
        tracks_to_score
            NATURAL JOIN track__artist
            JOIN collaboration_artist_strength USING (artist_id)
    GROUP BY 1
)
  , label_affinity_labels AS (
    -- Labels that the user's followed/starred artists release on, weighted by
    -- how strongly those artists are followed (starred counts double, and a
    -- label gets the strongest connection among them).
    SELECT
        artist_label_track_count.label_id
      , MAX(followed_artists.follow_weight) AS label_weight
    FROM
        followed_artists
            JOIN artist_label_track_count ON artist_label_track_count.artist_id = followed_artists.artist_id
    GROUP BY artist_label_track_count.label_id
)
  , label_affinity_scores AS (
    -- Reward candidate tracks by how many tracks their artists have released on
    -- those same labels. Followed/starred artists themselves are excluded since
    -- they are already rewarded through the artist_follow score.
    SELECT
        track_id
      , SUM(artist_label_track_count.track_count * label_affinity_labels.label_weight) AS label_affinity_score
    FROM
        tracks_to_score
            NATURAL JOIN track__artist
            JOIN artist_label_track_count USING (artist_id)
            JOIN label_affinity_labels USING (label_id)
    WHERE
        artist_id NOT IN (SELECT artist_id FROM followed_artists)
    GROUP BY track_id
)
  , user_score_weights AS (
    SELECT
        user_track_score_weight_code
      , user_track_score_weight_multiplier
    FROM
        user_track_score_weight
    WHERE
        meta_account_user_id = ${sql`${userId}`}
)
  , new_tracks_with_scores AS (
    SELECT
        track_id
      , artists_starred
      , label_starred
      , user__track_heard
      , COALESCE(label_score, 0) * COALESCE(label_multiplier, 0) +
        COALESCE(artist_score, 0) * COALESCE(artist_multiplier, 0) +
        COALESCE(artist_follow_score, 0) * COALESCE(artist_follow_multiplier, 0) +
        COALESCE(label_follow_score, 0) * COALESCE(label_follow_multiplier, 0) +
        COALESCE(added_score.score, 0) * COALESCE(date_added_multiplier, 0) +
        COALESCE(released_score.score, 0) * COALESCE(date_released_multiplier, 0) +
        COALESCE(published_score.score, 0) * COALESCE(date_published_multiplier, 0) +
        COALESCE(collaboration_score, 0) * COALESCE(artist_collaboration_multiplier, 0) +
        COALESCE(label_affinity_score, 0) * COALESCE(label_affinity_multiplier, 0)
      AS score
      , JSON_BUILD_OBJECT(
          'artist', JSON_BUILD_OBJECT('score', COALESCE(artist_score, 0), 'weight', artist_multiplier),
          'artist_follow', JSON_BUILD_OBJECT('score', COALESCE(artist_follow_score, 0), 'weight', artist_follow_multiplier),
          'artist_collaboration', JSON_BUILD_OBJECT('score', COALESCE(collaboration_score, 0), 'weight', artist_collaboration_multiplier),
          'label_affinity', JSON_BUILD_OBJECT('score', COALESCE(label_affinity_score, 0), 'weight', label_affinity_multiplier),
          'label', JSON_BUILD_OBJECT('score', COALESCE(label_score, 0), 'weight', label_multiplier),
          'label_follow', JSON_BUILD_OBJECT('score', COALESCE(label_follow_score, 0), 'weight', label_follow_multiplier),
          'date_added', JSON_BUILD_OBJECT('score', ROUND(added_score.score, 1), 'weight', date_added_multiplier),
          'date_released',
          JSON_BUILD_OBJECT('score', ROUND(released_score.score, 1), 'weight', date_released_multiplier),
          'date_published',
          JSON_BUILD_OBJECT('score', ROUND(published_score.score, 1), 'weight', date_published_multiplier),
          'artists_starred', artists_starred,
          'label_starred', label_starred
        )
      AS score_details
    FROM
        (SELECT
             track_id
           , NULL AS user__track_heard
           , label_score
           , artist_score
           , label_follow_score
           , artist_follow_score
           , collaboration_score
           , label_affinity_score
           , artists_starred
           , label_starred
           , (SELECT
                  user_track_score_weight_multiplier
              FROM
                  user_score_weights
              WHERE
                  user_track_score_weight_code = 'label'
             ) AS label_multiplier
           , (SELECT
                  user_track_score_weight_multiplier
              FROM
                  user_score_weights
              WHERE
                  user_track_score_weight_code = 'artist'
             ) AS artist_multiplier
           , (SELECT
                  user_track_score_weight_multiplier
              FROM
                  user_score_weights
              WHERE
                  user_track_score_weight_code = 'artist_follow'
             ) AS artist_follow_multiplier
           , (SELECT
                  user_track_score_weight_multiplier
              FROM
                  user_score_weights
              WHERE
                  user_track_score_weight_code = 'label_follow'
             ) AS label_follow_multiplier
           , (SELECT
                  user_track_score_weight_multiplier
              FROM
                  user_score_weights
              WHERE
                  user_track_score_weight_code = 'date_added'
             ) AS date_added_multiplier
           , (SELECT
                  user_track_score_weight_multiplier
              FROM
                  user_score_weights
              WHERE
                  user_track_score_weight_code = 'date_released'
             ) AS date_released_multiplier
           , (SELECT
                  user_track_score_weight_multiplier
              FROM
                  user_score_weights
              WHERE
                  user_track_score_weight_code = 'date_published'
             ) AS date_published_multiplier
           , (SELECT
                  user_track_score_weight_multiplier
              FROM
                  user_score_weights
              WHERE
                  user_track_score_weight_code = 'artist_collaboration'
             ) AS artist_collaboration_multiplier
           , (SELECT
                  user_track_score_weight_multiplier
              FROM
                  user_score_weights
              WHERE
                  user_track_score_weight_code = 'label_affinity'
             ) AS label_affinity_multiplier
         FROM
            tracks_to_score
                 NATURAL LEFT JOIN label_scores
                 NATURAL LEFT JOIN artist_scores
                 NATURAL LEFT JOIN label_follow_scores
                 NATURAL LEFT JOIN artist_follow_scores
                 NATURAL LEFT JOIN collaboration_scores
                 NATURAL LEFT JOIN label_affinity_scores
        ) AS tracks
            LEFT JOIN track_date_added_score AS added_score USING (track_id)
            LEFT JOIN track_date_released_score AS released_score USING (track_id)
            LEFT JOIN track_date_published_score AS published_score USING (track_id)
          ${sort}
          LIMIT ${sql`${limits.new}`} OFFSET ${sql`${offsets.new}`}
      )
        , heard_tracks AS (
          SELECT track_id, user__track_heard
          FROM user_store_tracks
          WHERE user__track_heard IS NOT NULL
      )
        , recently_heard AS (
          SELECT *
          FROM heard_tracks 
          ORDER BY user__track_heard DESC NULLS LAST
          LIMIT ${sql`${limits.heard}`} OFFSET ${sql`${offsets.heard}`}
      )
        , recently_added AS (
          SELECT track_id
               , track_added
          FROM user_store_tracks
          WHERE is_unheard
          ORDER BY track_added DESC NULLS LAST
          LIMIT ${sql`${limits.recentlyAdded}`} OFFSET ${sql`${offsets.recentlyAdded}`}
      )
         , limited_tracks AS (
          SELECT DISTINCT track_id
          FROM
          (
            SELECT track_id FROM new_tracks_with_scores
            UNION ALL
            SELECT track_id FROM recently_heard
            UNION ALL
            SELECT track_id FROM recently_added
          ) t
      )
         , tracks_with_details AS (
          SELECT track_id AS id
               , track_details->>'title' AS title
               , user__track_heard AS heard
               , track_details->>'duration' AS duration
               , cast(track_details->>'added' AS DATE) AS added
               , track_details->'artists' AS artists
               , track_details->>'version' AS version
               , track_details->'labels' AS labels
               , track_details->'remixers' AS remixers
               , track_details->'keys' AS keys
               , track_details->'genres' AS genres
               , track_details->'previews' AS previews
               , track_details->'stores' AS stores
               , cast(track_details->>'released' AS DATE) AS released
               , cast(track_details->>'published' AS DATE) AS published
               , track_details->'releases' AS releases
               , track_details->'source_details' AS source_details
               , COALESCE(user_track_carts.carts, '[]'::JSON) AS carts
          FROM limited_tracks lt
                   NATURAL JOIN track_details
                   NATURAL LEFT JOIN heard_tracks
                   NATURAL LEFT JOIN user_track_carts
      )
         , new_tracks_with_details AS (
          SELECT JSON_AGG(t) AS new_tracks
          FROM ( -- TODO: Why is the order by needed also here (also in new_tracks_with_scores)
          -- TODO: do the sort parameters in the request even matter when this is here?
                   SELECT * FROM tracks_with_details 
                   JOIN new_tracks_with_scores ON (id = track_id)
                   ${sort}
               ) t
      )
         , heard_tracks_with_details AS (
          SELECT JSON_AGG(t) AS heard_tracks
          FROM (
                   SELECT * FROM tracks_with_details
                   JOIN recently_heard ON (id = track_id)
                   ORDER BY user__track_heard DESC
               ) t
      )
         , recently_added_tracks_with_details AS (
          SELECT JSON_AGG(t) AS recently_added
          FROM (
                   SELECT * FROM tracks_with_details
                   JOIN recently_added ON (id = track_id)
                   ORDER BY recently_added.track_added DESC
               ) t
      )
      SELECT JSON_BUILD_OBJECT(
              'new', CASE WHEN new_tracks IS NULL THEN '[]'::JSON ELSE new_tracks END,
              'heard', CASE WHEN heard_tracks IS NULL THEN '[]'::JSON ELSE heard_tracks END,
              'recentlyAdded', CASE WHEN recently_added IS NULL THEN '[]'::JSON ELSE recently_added END
          ) AS tracks
           , (SELECT COUNT(*) FROM new_tracks) :: INT AS "newTotal"
           , user_tracks_meta.heard_total :: INT AS "heardTotal"
           , user_tracks_meta.recent_total :: INT AS "recentlyAddedTotal"
           , user_tracks_meta.total :: INT AS "totalTracks"
           , COALESCE(${sql`${notHeardBefore}`}::TIMESTAMP, NOW()) AS "notHeardBefore"
      FROM new_tracks_with_details
         , heard_tracks_with_details
         , recently_added_tracks_with_details
         , user_tracks_meta`,
      )
      .then((rows) => R.head(rows) as UserTracksRow)
  })

  const lists = {} as Record<UserTrackListName, { tracks: UserListTrack[]; page: { offset: number; limit: number; total: number } }>
  for (const list of USER_TRACK_LISTS) {
    const tracks = R.uniqBy(R.prop('track_id'), res.tracks[list])
    if (tracks.length < res.tracks[list].length) {
      logger.error('Duplicate tracks found in user tracks', { list, duplicates: R.difference(res.tracks[list], tracks) })
    }
    lists[list] = {
      tracks,
      page: { offset: Number(offsets[list]), limit: Number(limits[list]), total: res[`${list}Total` as 'newTotal' | 'heardTotal' | 'recentlyAddedTotal'] },
    }
  }

  return { lists, meta: { totalTracks: res.totalTracks, notHeardBefore: res.notHeardBefore } }
}

export const addArtistOnLabelToIgnore = (tx: Tx, artistId: number, labelId: number, userId: number) =>
  tx.queryRowsAsync<{ user__artist__label_ignore_id: number }>(
    // language=PostgreSQL
    sql`-- addArtistOnLabelToIgnore
INSERT INTO user__artist__label_ignore
    (meta_account_user_id, artist_id, label_id)
VALUES ( ${userId}
       , ${artistId}
       , ${labelId})
ON CONFLICT ON CONSTRAINT user__artist__label_ignore_unique DO NOTHING
RETURNING user__artist__label_ignore_id
`,
  )

export const deleteArtistsOnLabelsIgnores = async (artistsOnLabelsIgnoreIds: number[]) =>
  pg.queryAsync(
    // language=PostgreSQL
    sql`-- removeArtistsOnLabelsIgnores
DELETE
FROM
    user__artist__label_ignore
WHERE
    user__artist__label_ignore_id = ANY (${artistsOnLabelsIgnoreIds})
`,
  )

export const addArtistsToIgnore = async (tx: Tx, artistIds: Array<number | string>, userId: number) => {
  for (const artistId of artistIds) {
    await tx.queryAsync(
      // language=PostgreSQL
      sql`--addToIgnore
INSERT INTO user__artist_ignore
    (meta_account_user_id, artist_id)
VALUES ( ${userId}
       , ${artistId})
ON CONFLICT ON CONSTRAINT user__artist_ignore_artist_id_meta_account_user_id_key DO NOTHING
`,
    )
  }
}

export const addLabelsToIgnore = async (tx: Tx, labelIds: Array<number | string>, userId: number) => {
  for (const labelId of labelIds) {
    await tx.queryAsync(
      // language=PostgreSQL
      sql`--addLabelToIgnore
INSERT INTO user__label_ignore
    (meta_account_user_id, label_id)
VALUES ( ${userId}
       , ${labelId})
ON CONFLICT ON CONSTRAINT user__label_ignore_label_id_meta_account_user_id_key DO NOTHING
`,
    )
  }
}

export const addReleasesToIgnore = async (tx: Tx, releaseIds: Array<number | string>, userId: number) => {
  for (const releaseId of releaseIds) {
    await tx.queryAsync(
      // language=PostgreSQL
      sql`--addLabelToIgnore
INSERT INTO user__release_ignore
    (meta_account_user_id, release_id)
VALUES ( ${userId}
       , ${releaseId})
ON CONFLICT ON CONSTRAINT user__release_ignore_release_id_meta_account_user_id_key DO NOTHING
`,
    )
  }
}

export const artistOnLabelInIgnore = async (tx: Tx, userId: number, artists: Array<{ id: number }>, labelId: number | null | undefined) => {
  const [{ isIgnored }] = await tx.queryRowsAsync<{ isIgnored: boolean }>(sql`--artistOnLabelInIgnore
SELECT EXISTS(
               SELECT user__artist__label_ignore_id
               from user__artist__label_ignore
               where meta_account_user_id = ${userId}
                 and label_id = ${labelId}
                 and artist_id = ANY (${artists.map(R.prop('id'))}::int[])
    ) AS "isIgnored"
`)

  return isIgnored
}

export const removeReleasesFromUser = (userId: number, releases: number[]) => {
  logger.debug('removeReleasesFromUser', { userId, releases })
  return pg.queryRowsAsync(
    // language=PostgreSQL
    sql`-- removeReleasesFromUser
DELETE
FROM user__track
WHERE
    track_id IN (
    SELECT track_id
    FROM release__track
    WHERE release_id = ANY (${releases})
  )
`,
  )
}

export const setTrackHeard = async (trackId: number | string, userId: number, heard: boolean) => {
  logger.debug('setTrackHeard', { trackId, userId, heard })
  const now = heard ? new Date() : null
  await pg.queryAsync(sql`-- setTrackHeard
UPDATE user__track SET user__track_heard = ${now}
WHERE track_id = ${trackId} AND meta_account_user_id = ${userId}
`)
  // Playing a track reads its notifications, wherever it was played. Un-hearing
  // does not make them unread again.
  if (heard) {
    await pg.queryAsync(sql`-- setTrackHeard: read notification events
UPDATE user_notification_event SET user_notification_event_read_at = ${now}
WHERE track_id = ${trackId}
  AND meta_account_user_id = ${userId}
  AND user_notification_event_read_at IS NULL
`)
  }
  return { heardAt: now ? now.toISOString() : null }
}

export const setAllHeard = async (userId: number, heard: boolean, interval?: string | null) => {
  const now = heard ? new Date() : null
  const result = await pg.queryAsync(sql`-- setAllHeard
UPDATE user__track SET user__track_heard = ${now}
WHERE track_id IN (
  SELECT track_id FROM user__track NATURAL JOIN track NATURAL JOIN store__track
  WHERE meta_account_user_id = ${userId}
    AND user__track_heard IS NULL
    AND store__track_released < NOW() - ${interval}::INTERVAL
)
`)
  return { heardAt: now ? now.toISOString() : null, count: result.rowCount }
}

export const deleteHeardSince = (userId: number, since: string | Date) =>
  pg.queryAsync(sql`-- deleteHeardSince
UPDATE user__track SET user__track_heard = NULL
WHERE meta_account_user_id = ${userId} AND user__track_heard >= ${since}
`)

export const queryHeardStatusForStoreIds = async (userId: number, storeUrl: string, storeTrackIds: Array<string | number>) => {
  const result: Record<string, { trackId: number; heard: string | null } | null> = Object.fromEntries(
    storeTrackIds.map((id) => [String(id), null]),
  )
  if (storeTrackIds.length === 0) return result
  const ids = storeTrackIds.map(String)
  const rows = await pg.queryRowsAsync<{ store_track_id: string; track_id: string | number; heard: Date | null }>(
    // language=PostgreSQL
    sql`-- queryHeardStatusForStoreIds
SELECT store__track.store__track_store_id AS store_track_id
     , track.track_id AS track_id
     , user__track.user__track_heard AS heard
FROM store
       NATURAL JOIN store__track
       NATURAL JOIN track
       JOIN user__track ON user__track.track_id = track.track_id
WHERE store.store_url = ${storeUrl}
  AND store__track.store__track_store_id = ANY (${ids})
  AND user__track.meta_account_user_id = ${userId}
`,
  )
  for (const row of rows) {
    result[row.store_track_id] = {
      trackId: Number(row.track_id),
      heard: row.heard ? row.heard.toISOString() : null,
    }
  }
  return result
}

export const addTrackToUser = async (tx: Tx, userId: number, trackId: number, sourceId: number | null | undefined) => {
  await tx.queryAsync(
    // language=PostgreSQL
    sql`--addTrackToUser
INSERT INTO user__track
  (track_id, meta_account_user_id, user__track_source)
VALUES
  (${trackId}, ${userId}, ${sourceId})
ON CONFLICT ON CONSTRAINT user__track_track_id_meta_account_user_id_key DO NOTHING
`,
  )
}

export const addTracksToUser = async (tx: Tx, userId: number, trackIds: number[], sourceId: number | null | undefined) => {
  await tx.queryAsync(
    // language=PostgreSQL
    sql`--addTracksToUser
WITH track_ids AS (
    SELECT UNNEST(${trackIds}::int[]) AS track_id
)
INSERT INTO user__track
  (track_id, meta_account_user_id, user__track_source)
SELECT track_id, ${userId}, ${sourceId} FROM track_ids
ON CONFLICT ON CONSTRAINT user__track_track_id_meta_account_user_id_key DO NOTHING
`,
  )
}

export const deletePlaylistFollowFromUser = async (userId: number, playlistId: number | string) => {
  pg.queryAsync(
    // language=PostgreSQL
    sql`-- deletePlaylistFollowFromUser
DELETE
FROM user__playlist_watch
WHERE
    meta_account_user_id = ${userId}
AND playlist_id = ${playlistId}`,
  )
}

export const queryUserScoreWeights = async (userId: number) => {
  return pg.queryRowsAsync<ScoreWeight>(
    // language=PostgreSQL
    sql`--queryUserScoreWeights
SELECT user_track_score_weight_code       AS property,
       user_track_score_weight_multiplier AS weight
FROM user_track_score_weight
WHERE meta_account_user_id = ${userId}
ORDER BY user_track_score_weight_code
`,
  )
}

export const updateUserScoreWeights = async (userId: number, weights: Array<{ property: string; weight: number }>) => {
  return pg.queryAsync(
    // language=PostgreSQL
    sql`--updateUserScoreWeights
UPDATE user_track_score_weight SET
user_track_score_weight_multiplier = w.weight
FROM json_to_recordset(${JSON.stringify(weights)}) AS w(property TEXT, weight FLOAT)
WHERE user_track_score_weight_code = w.property
`,
  )
}

export const queryNotificationOwner = async (notificationId: number) => {
  return pg.queryRowsAsync<{ ownerUserId: number }>(
    // language=PostgreSQL
    sql`--queryNotificationOwner
SELECT
  meta_account_user_id AS "ownerUserId"
FROM user_search_notification
WHERE
  user_search_notification_id = ${notificationId}
`,
  )
}

const followTypeToTable: Record<FollowType, string> = {
  artists: 'store__artist_watch__user',
  labels: 'store__label_watch__user',
  playlists: 'user__playlist_watch',
}
export const queryFollowOwner = async (type: FollowType, followId: number | string) => {
  return pg.queryRowsAsync<{ ownerUserId: number }>(
    sql`--queryFollowOwner
SELECT
  meta_account_user_id AS "ownerUserId"
FROM `
      .append(followTypeToTable[type])
      .append(sql` WHERE `)
      .append(`${followTypeToTable[type]}_id`)
      .append(` = ${followId}`),
  )
}

export const queryNotifications = async (userId: number, stores: string[] | null | undefined) =>
  pg.queryRowsAsync<SearchNotification>(
    // language=PostgreSQL
    sql`--queryNotifications
WITH notification_data AS (
  SELECT 
    user_search_notification_id AS id, 
    user_search_notification_string AS text, 
    store_name AS "storeName",
    store_purchase_available AS "purchaseAvailable",
    CASE 
      WHEN user_search_notification_string ~ '^artist:(\\d+)$' 
      THEN (regexp_match(user_search_notification_string, '^artist:(\\d+)$'))[1]::INTEGER 
      ELSE NULL 
    END AS artist_id,
    CASE 
      WHEN user_search_notification_string ~ '^label:(\\d+)$' 
      THEN (regexp_match(user_search_notification_string, '^label:(\\d+)$'))[1]::INTEGER 
      ELSE NULL 
    END AS label_id
  FROM user_search_notification 
  NATURAL JOIN user_search_notification__store 
  NATURAL JOIN store
  WHERE meta_account_user_id = ${userId} AND
        (${stores} :: TEXT IS NULL OR LOWER(store_name) = ANY(${stores}))
)
SELECT 
  id,
  text,
  "storeName",
  "purchaseAvailable",
  CASE
    WHEN notification_data.artist_id IS NOT NULL THEN COALESCE(artist.artist_name, text)
    WHEN notification_data.label_id IS NOT NULL THEN COALESCE(label.label_name, text)
    ELSE text
  END AS "displayName"
FROM notification_data
LEFT JOIN artist ON notification_data.artist_id = artist.artist_id
LEFT JOIN label ON notification_data.label_id = label.label_id
`,
  )

export const updateNotifications = async (tx: Tx, userId: number, operations: Array<{ op: 'add' | 'remove'; text: string; storeName: string }>) => {
  for (const { op, text, storeName } of operations) {
    const [{ notificationId }] = await tx.queryRowsAsync<{ notificationId: number }>(
      // language=PostgreSQL
      sql`--insertNotification user_search_notification
      INSERT INTO user_search_notification (meta_account_user_id, user_search_notification_string)
      VALUES (${userId}, LOWER(${text}))
      ON CONFLICT ON CONSTRAINT user_search_notification_meta_account_user_id_user_search_n_key DO UPDATE
      SET meta_account_user_id = ${userId} -- This is here only so that RETURNING always returns a row
      RETURNING user_search_notification_id AS "notificationId"
      `,
    )

    if (op === 'add') {
      await tx.queryAsync(
        // language=PostgreSQL
        sql`--store notification stores
INSERT INTO user_search_notification__store (user_search_notification_id, store_id)
SELECT ${notificationId}, store_id
FROM store
WHERE LOWER(store_name) = LOWER(${storeName})
        `,
      )
    } else if (op === 'remove') {
      await tx.queryAsync(
        // language=PostgreSQL
        sql`--store notification stores
DELETE
FROM user_search_notification__store
WHERE user_search_notification_id = ${notificationId}
  AND store_id = (SELECT store_id
                  FROM store
                  WHERE LOWER(store_name) = LOWER(${storeName}))
        `,
      )
    }
    const [{ subscriptionsExist }] = await tx.queryRowsAsync<{ subscriptionsExist: boolean }>(
      // language=PostgreSQL
      sql`--deleteNotification search for store notifications
SELECT EXISTS (SELECT 1
               FROM user_search_notification__store
               WHERE user_search_notification_id = ${notificationId}) AS "subscriptionsExist"
    `,
    )

    if (!subscriptionsExist) {
      logger.info('no stores exits, removing notification')
      tx.queryAsync(
        // language=PostgreSQL
        sql`--deleteNotification
    DELETE
    FROM user_search_notification
    WHERE user_search_notification_id = ${notificationId}
    `,
      )
    }
  }
}

export const getTracksWithIds = async (trackIds: number[]) =>
  pg.queryRowsAsync(
    // language=PostgreSQL
    sql`--getTracksWithIds
SELECT * FROM track_details(${trackIds})
`,
  )

export const setFollowStarred = async (type: FollowType, followId: number | string, starred: boolean) => {
  return pg.queryRowsAsync(
    sql`--setFollowStarred
UPDATE `
      .append(followTypeToTable[type])
      .append(sql` SET `)
      .append(`${followTypeToTable[type]}_starred`)
      .append(sql` = ${starred}`)
      .append(' WHERE ')
      .append(`${followTypeToTable[type]}_id`)
      .append(sql` = ${followId}`),
  )
}

export const queryUserSettings = async (userId: number) => {
  const [settings] = await pg.queryRowsAsync<UserSettings>(
    // language=PostgreSQL
    sql`SELECT COALESCE(s.email, d.email) AS email, COALESCE(s.emailVerified, d.emailVerified) AS "emailVerified"
FROM (SELECT meta_account_email_address AS email, meta_account_email_verified AS emailVerified, 1 AS query_id
      FROM meta_account_email
      WHERE meta_account_user_id = ${userId}) s
         RIGHT JOIN (SELECT NULL AS email, FALSE AS emailVerified, 1 AS query_id) d ON s.query_id = d.query_id
    `,
  )

  return settings
}

export const queryAuthorizations = async (userId: number) => {
  const [{ authorizations }] = await pg.queryRowsAsync<{ authorizations: StoreAuthorization[] }>(
    // language=PostgreSQL
    sql`WITH authorizations AS
               (SELECT JSON_AGG(
                           JSON_BUILD_OBJECT(
                               'store_name', store_name,
                               'has_write_access', user__store_authorization_scopes @>
                                                   '{playlist-modify-private,playlist-modify-public,user-follow-modify}')) AS authorizations
                FROM
                  store
                  NATURAL JOIN user__store_authorization
                WHERE meta_account_user_id = ${userId})
        SELECT CASE WHEN authorizations IS NULL THEN '[]'::JSON ELSE authorizations END
        FROM
          authorizations
    `,
  )
  return authorizations
}

export const deleteAuthorization = async (userId: number, storeName: string) => {
  await pg.queryAsync(
    // language=PostgreSQL
    sql`DELETE
FROM
    user__store_authorization
WHERE
      meta_account_user_id = ${userId}
  AND store_id = (SELECT store_id FROM store WHERE LOWER(store_name) = LOWER(${storeName}))
`,
  )
}

export const upsertEmail = async (userId: number, email: string) =>
  pg.queryRowsAsync(
    // language=PostgreSQL
    sql`-- updateEmail
INSERT INTO meta_account_email (meta_account_email_address, meta_account_user_id, meta_account_email_verification_code)
VALUES (${email}, ${userId}, uuid_generate_v4())
ON CONFLICT ON CONSTRAINT meta_account_email_meta_account_user_id_key
  DO UPDATE SET meta_account_email_address           = EXCLUDED.meta_account_email_address
              , meta_account_email_verified          = FALSE
              , meta_account_email_verification_code = uuid_generate_v4()
    `,
  )

export const getEmailVerificationCode = async (userId: number) => {
  const [{ verificationCode }] = await pg.queryRowsAsync<{ verificationCode: string }>(
    // language=PostgreSQL
    sql`-- getEmailVerificationCode
    SELECT meta_account_email_verification_code AS "verificationCode"
    FROM meta_account_email
    WHERE meta_account_user_id = ${userId}
    `,
  )

  return verificationCode
}

export const insertNotificationAudioSample = async (userId: number, bucketName: string, objectKey: string, url: string, fileSize: number, fileType: string, filename: string) => {
  const [sample] = await pg.queryRowsAsync<{ id: number }>(
    // language=PostgreSQL
    sql`-- insertNotificationAudioSample
    INSERT INTO user_notification_audio_sample (
      meta_account_user_id,
      user_notification_audio_sample_bucket_name,
      user_notification_audio_sample_object_key,
      user_notification_audio_sample_url,
      user_notification_audio_sample_file_size,
      user_notification_audio_sample_file_type,
      user_notification_audio_sample_filename
    )
    VALUES (
      ${userId},
      ${bucketName},
      ${objectKey},
      ${url},
      ${fileSize},
      ${fileType},
      ${filename}
    )
    RETURNING user_notification_audio_sample_id AS id
    `,
  )
  return sample
}

export const queryNotificationAudioSamples = async (userId: number) => {
  return await pg.queryRowsAsync<NotificationAudioSample>(
    // language=PostgreSQL
    sql`-- getNotificationAudioSamples
    SELECT
      user_notification_audio_sample_id AS id,
      user_notification_audio_sample_url AS url,
      user_notification_audio_sample_object_key AS "objectKey",
      user_notification_audio_sample_file_size AS "fileSize",
      user_notification_audio_sample_file_type AS "fileType",
      user_notification_audio_sample_filename AS filename,
      user_notification_audio_sample_created_at AS "createdAt",
      user_notification_audio_sample_waveform_url AS "waveformUrl",
      user_notification_audio_sample_waveform_object_key AS "waveformObjectKey",
      user_notification_audio_sample_duration_ms AS "durationMs",
      mc."matchCount"
    FROM user_notification_audio_sample
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::INT AS "matchCount"
      FROM user_notification_audio_sample_match m
      WHERE m.user_notification_audio_sample_id = user_notification_audio_sample.user_notification_audio_sample_id
    ) mc ON TRUE
    WHERE meta_account_user_id = ${userId}
    ORDER BY user_notification_audio_sample_created_at DESC
    `,
  )
}

// Records the waveform image rendered from a sample and the sample's duration.
export const updateNotificationAudioSampleWaveform = async (sampleId: number, { waveformObjectKey, waveformUrl, durationMs }: { waveformObjectKey: string; waveformUrl: string; durationMs: number }) => {
  await pg.queryAsync(
    // language=PostgreSQL
    sql`-- updateNotificationAudioSampleWaveform
    UPDATE user_notification_audio_sample
    SET user_notification_audio_sample_waveform_object_key = ${waveformObjectKey},
        user_notification_audio_sample_waveform_url = ${waveformUrl},
        user_notification_audio_sample_duration_ms = ${durationMs}
    WHERE user_notification_audio_sample_id = ${sampleId}
    `,
  )
}

// Samples (of all users) uploaded before waveforms were rendered at upload, for the backfill script.
// Keyset paged on the id, so samples that cannot be decoded do not hold up the ones after them.
export const queryNotificationAudioSamplesWithoutWaveform = async (afterId: number, limit: number) =>
  pg.queryRowsAsync<NotificationAudioSampleWithoutWaveform>(
    // language=PostgreSQL
    sql`-- queryNotificationAudioSamplesWithoutWaveform
    SELECT
      user_notification_audio_sample_id AS id,
      meta_account_user_id AS "userId",
      user_notification_audio_sample_bucket_name AS "bucketName",
      user_notification_audio_sample_object_key AS "objectKey",
      user_notification_audio_sample_file_type AS "fileType",
      user_notification_audio_sample_filename AS filename
    FROM user_notification_audio_sample
    WHERE user_notification_audio_sample_waveform_url IS NULL
      AND user_notification_audio_sample_id > ${afterId}
    ORDER BY user_notification_audio_sample_id
    LIMIT ${limit}
    `,
  )

export const deleteNotificationAudioSample = async (userId: number, sampleId: number) => {
  await pg.queryAsync(
    // language=PostgreSQL
    sql`-- deleteNotificationAudioSample
    DELETE FROM user_notification_audio_sample
    WHERE user_notification_audio_sample_id = ${sampleId}
      AND meta_account_user_id = ${userId}
    `,
  )
}
