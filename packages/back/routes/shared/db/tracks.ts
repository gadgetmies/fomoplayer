import type { TrackDetails } from 'fomoplayer_shared/types'
import shared = require('fomoplayer_shared')
const pg = shared.db.pg
import sql from 'sql-template-strings'

export const queryTracksForStoreIds = async (storeName: string, storeTrackIds: string[]) => {
  const [{ track_ids }] = await pg.queryRowsAsync<{ track_ids: number[] | null }>(
    //language=PostgreSQL
    sql`-- queryTracksForStoreIds
SELECT
    ARRAY_AGG(track_id)
FROM
    track
        NATURAL JOIN store__track
        NATURAL JOIN store
WHERE
      store_name = ${storeName}
  AND store__track_store_id = ANY (${storeTrackIds}) 
      `,
  )
  return track_ids
}

export const queryTrackDetails = async (trackIds: number[]) =>
  await pg.queryRowsAsync<TrackDetails>(
    //language=PostgreSQL
    sql`-- queryTrackDetails
SELECT * FROM track_details(${trackIds})
    `,
  )

export const queryTrackIdMappingForStoreUrl = async (storeUrl: string, storeTrackIds: (string | number)[] | null | undefined) => {
  if (!storeTrackIds || storeTrackIds.length === 0) return {}
  const ids = storeTrackIds.map(String)
  const rows = await pg.queryRowsAsync<{ track_id: number; store_track_id: string }>(
    //language=PostgreSQL
    sql`-- queryTrackIdMappingForStoreUrl
      SELECT track_id, store__track_store_id AS store_track_id
      FROM
        track
        NATURAL JOIN store__track
        NATURAL JOIN store
      WHERE store_url = ${storeUrl}
        AND store__track_store_id = ANY (${ids})
    `,
  )
  return rows.reduce<Record<string, number>>((acc, { store_track_id, track_id }) => {
    acc[store_track_id] = track_id
    return acc
  }, {})
}

export const queryStoredTracksForUrls = async (urls: string[]) => {
  const [{ track_details }] = await pg.queryRowsAsync<{ track_details: { id: number; url: string }[] }>(
    //language=PostgreSQL
    sql`-- queryStoredTracksForUrls
    WITH tracks AS (SELECT JSON_AGG(JSON_BUILD_OBJECT('id', track_id, 'url', store__track_url)) AS track_details
                    FROM
                      track
                      NATURAL JOIN store__track
                    WHERE store__track_url = ANY (${urls}))
    SELECT CASE WHEN track_details IS NULL THEN '[]'::JSON ELSE track_details END AS track_details
    FROM
      tracks
    `,
  )
  return track_details
}
