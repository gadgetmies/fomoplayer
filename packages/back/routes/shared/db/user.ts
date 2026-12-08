import BPromise = require('bluebird')
import sql from 'sql-template-strings'

import type { Connection } from 'pg-using-bluebird'
import shared = require('fomoplayer_shared')
const pg = shared.db.pg

export const updateIgnoresInUserTracks = (tx: Pick<Connection, 'queryRowsAsync'>, userIds: number[]) =>
  tx.queryRowsAsync<never>(
    // language=PostgreSQL
    sql`-- updateIgnoresInUserTracks
WITH
  user_details AS (
    SELECT unnest(${userIds}::INTEGER[]) AS meta_account_user_id
  )

UPDATE user__track
SET user__track_ignored = NOW()
WHERE
    track_id IN (
    SELECT
      track_id
    FROM
      user_details
      NATURAL JOIN user__artist__label_ignore
      NATURAL JOIN track__label
      NATURAL JOIN track__artist
    UNION ALL
    SELECT
      track_id
    FROM
      user_details
      NATURAL JOIN user__artist_ignore
      NATURAL JOIN track__artist
    UNION ALL
    SELECT
      track_id
    FROM
      user_details
      NATURAL JOIN user__label_ignore
      NATURAL JOIN track__label
    UNION ALL
    SELECT
      track_id
    FROM
      user_details
      NATURAL JOIN user__release_ignore
      NATURAL JOIN release__track
  )
`,
  )

export const insertUserPlaylistFollow = async (
  userId: number,
  storeName: string,
  playlistId: string,
  playlistTitle: string,
  playlistType: string | undefined = undefined,
) => {
  return BPromise.using(pg.getTransaction(), async (tx) => {
    const res = await tx.queryRowsAsync<{ id: number }>(
      // language=PostgreSQL
      sql`-- insertUserPlaylistFollow SELECT playlist_id
      SELECT playlist_id AS id
      FROM
        playlist
        NATURAL JOIN store_playlist_type
      WHERE playlist_store_id = ${playlistId}
        AND (
          ((${playlistType}::TEXT IS NULL OR ${playlistType} = 'playlist') AND store_playlist_type_store_id IS NULL) OR
          store_playlist_type_store_id = ${playlistType})
        AND store_id = (SELECT store_id FROM store WHERE LOWER(store_name) = LOWER(${storeName}))
      `,
    )

    let id: number
    if (res.length === 1) {
      id = res[0].id
    } else {
      const r = await tx.queryRowsAsync<{ id: number }>(
        // language=PostgreSQL
        sql`-- insertUserPlaylistFollow INSERT INTO playlist
        INSERT INTO playlist
          (playlist_store_id, playlist_title, store_playlist_type_id)
          (SELECT ${playlistId}
                , ${playlistTitle}
                , store_playlist_type_id
           FROM
             store
             NATURAL JOIN store_playlist_type
           WHERE LOWER(store_name) = LOWER(${storeName})
             AND (((${playlistType}::TEXT IS NULL OR ${playlistType} = 'playlist') AND
                   store_playlist_type_store_id IS NULL) OR
                  store_playlist_type_store_id = ${playlistType}))
        RETURNING playlist_id AS id`,
      )

      id = r[0].id
    }

    await tx.queryRowsAsync(
      // language=PostgreSQL
      sql`-- insertUserPlaylistFollow INSERT INTO user__playlist_watch
INSERT INTO user__playlist_watch
  (playlist_id, meta_account_user_id)
VALUES
  (${id}, ${userId})
ON CONFLICT DO NOTHING`,
    )

    const [{ followId }] = await tx.queryRowsAsync<{ followId: number }>(
      // language=PostgreSQL
      sql`-- SELECT user__playlist_watch_id
SELECT
  user__playlist_watch_id AS "followId"
FROM user__playlist_watch
WHERE
    playlist_id = ${id}
AND meta_account_user_id = ${userId}`,
    )

    return { playlistId: id, followId }
  })
}
