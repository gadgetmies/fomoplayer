import sql from 'sql-template-strings'
import shared = require('fomoplayer_shared')
const pg = shared.db.pg

export const queryPreviewDetails = (previewId: number | string) =>
  pg
    .queryRowsAsync<{ url: string; start_ms: number | null; end_ms: number | null; store_track_id: string }>(
      //language=PostgreSQL
      sql`-- queryPreviewDetails
SELECT
  store__track_preview_url      AS url
, store__track_preview_start_ms AS start_ms
, store__track_preview_end_ms   AS end_ms
, store__track_store_id         AS store_track_id
FROM
  store__track_preview
  NATURAL JOIN store__track
WHERE
  store__track_preview_id = ${previewId}
`,
    )
    //.then(([details]) => details) // TODO: this only returns the first match. There might be more.
