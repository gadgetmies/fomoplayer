import sql from 'sql-template-strings'
import { pg } from './db'

export const removeSources = async (sourceIds: number[]) =>
  await pg.queryRowsAsync(
    // language=PostgreSQL
    sql`
DELETE from source WHERE source_id = ANY(${sourceIds})
`,
  )
