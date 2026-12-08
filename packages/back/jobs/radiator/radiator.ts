import { readFileSync, readdirSync } from 'fs'
import shared = require('fomoplayer_shared')
const { pg } = shared.db
import sql from 'sql-template-strings'
import path = require('path')
const logger = shared.logger(__filename)
import { runRadiatorQuery } from './run-query'

const queriesPath = `${__dirname}/queries/`
const queryFiles = readdirSync(path.resolve(queriesPath))

export = Object.fromEntries(
  queryFiles
    .map((file) => [file, readFileSync(`${queriesPath}/${file}`, 'utf8')])
    .map(([file, query]) => {
      logger.info(`Initialising radiator query job for: ${file}`)
      return [file, () => runRadiatorQuery(query)]
    }),
)
;(async () => {
  for (const file of queryFiles) {
    await pg.queryAsync(sql`
      -- Ensure radiator job exists
      INSERT INTO job (job_name)
      VALUES (${file})
      ON CONFLICT DO NOTHING
    `)
    await pg.queryAsync(
      sql`
        -- Ensure radiator job is scheduled
        INSERT INTO job_schedule (job_id, job_schedule)
        SELECT job_id, '0 6 * * *'
        FROM
          job
        WHERE job_name = ${file}
        ON CONFLICT DO NOTHING
      `,
    )
  }
})()
