import sql from 'sql-template-strings'
import { pg } from './db'

export const queryArtistsForTracks = async (addedTracks: number[]) =>
  pg.queryRowsAsync<{ artistIds: number[] }>(
    // language=PostgreSQL
    sql`
SELECT
    ARRAY_AGG(artist_id) AS "artistIds"
FROM
    track
        NATURAL JOIN track__artist
WHERE
    track_id = ANY (${addedTracks})
`,
  )

export const removeArtists = async (artistIds: number[]) =>
  await pg.queryRowsAsync(
    // language=PostgreSQL
    sql`
DELETE FROM artist WHERE artist_id = ANY(${artistIds})
`,
  )
