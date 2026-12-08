import shared = require('fomoplayer_shared')
const pg = shared.db.pg
import sql from 'sql-template-strings'

export const removeOldSources = () =>
  pg.queryAsync(sql`-- removeOldSources
DELETE
FROM
  source
WHERE source_id IN (SELECT source_id FROM source WHERE source_added < NOW() - INTERVAL '4 months' LIMIT 200)
;
`)
