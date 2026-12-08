import sql from 'sql-template-strings'
import { pg } from './db'

export const queryReleasesForTracks = async (addedTracks: number[]) =>
  pg.queryRowsAsync<{ releaseIds: number[] }>(
    // language=PostgreSQL
    sql`
SELECT
    ARRAY_AGG(release_id) AS "releaseIds"
FROM
    track
        NATURAL JOIN release__track
WHERE
    track_id = ANY (${addedTracks})
`,
  )

export const removeReleases = async (releaseIds: number[]) => {
  await pg.queryRowsAsync(
    // language=PostgreSQL
    sql`
DELETE FROM store__release WHERE release_id = ANY(${releaseIds})
`,
  )
  await pg.queryRowsAsync(
    // language=PostgreSQL
    sql`
DELETE FROM release WHERE release_id = ANY(${releaseIds})
`,
  )
}
