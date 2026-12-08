import sql from 'sql-template-strings'
import { pg } from './db'

export const queryLabelsForTracks = async (addedTracks: number[]) =>
  pg.queryRowsAsync<{ labelIds: number[] }>(
    // language=PostgreSQL
    sql`
SELECT
    ARRAY_AGG(label_id) AS "labelIds"
FROM
    track
        NATURAL JOIN track__label
WHERE
    track_id = ANY (${addedTracks})
`,
  )

export const removeLabels = async (labelIds: number[]) =>
  await pg.queryRowsAsync(
    // language=PostgreSQL
    sql`
DELETE FROM label WHERE label_id = ANY(${labelIds})
`,
  )
