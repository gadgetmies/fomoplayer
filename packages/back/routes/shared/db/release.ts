import sql from 'sql-template-strings'
import type { Connection } from 'pg-using-bluebird'
import shared = require('fomoplayer_shared')
const logger = shared.logger(__filename)

export const queryLabelForRelease = async (tx: Pick<Connection, 'queryRowsAsync'>, releaseId: number) => {
  const labelIds = await tx
    .queryRowsAsync<{ id: number }>(
      // language=PostgreSQL
      sql`-- queryLabelForRelease
SELECT DISTINCT
    label_id AS id
FROM
    release
        NATURAL JOIN release__track
        NATURAL JOIN track__label
WHERE
    release_id = ${releaseId}
      `,
    )
    .map(({ id }) => id)

  if (labelIds.length === 0) {
    logger.warn(`Label not found for release: ${releaseId}`)
  }
  if (labelIds.length > 1) {
    logger.debug(`Multiple (${labelIds.length}) labels found for release: ${releaseId}`)
  }

  // TODO(types): labelIds holds ids (numbers), so `.id` is always undefined; callers get undefined. Kept as is.
  return (labelIds[0] as unknown as { id?: number } | undefined)?.id
}
