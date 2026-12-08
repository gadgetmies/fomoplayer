import shared = require('fomoplayer_shared')
const pg = shared.db.pg
import sql from 'sql-template-strings'

interface OperationRow {
  uuid: string
  name: string
  data: unknown
  created: Date
  finished: Date | null
  error: boolean | null
}

export const createOperation = async (name: string, userId: number, data: unknown, f: unknown) => {
  // TODO(types): the awaited chain resolves to the result of the UPDATE query (not the inserted rows), so this
  // destructuring would throw; `createOperation` is unused. Left unchanged.
  const [{ meta_operation_uuid: uuid }] = (await pg
    .queryRowsAsync<{ meta_operation_uuid: string }>(
      // language=PostgreSQL
      sql`
INSERT INTO meta_operation (meta_operation_name, meta_account_user_id, meta_operation_data)
SELECT ${name}, meta_account_user_id, ${JSON.stringify(data)} :: JSONB
FROM meta_account WHERE meta_account_user_id = ${userId}
RETURNING meta_operation_uuid
`,
    )
    .then((data) =>
      pg.queryAsync(
        // language=PostgreSQL
        sql`
    UPDATE meta_operation SET
        meta_operation_finished = NOW(),
        meta_operation_error = false,
        meta_operation_data = ${JSON.stringify(data)} :: JSONB
    WHERE meta_operation_uuid = ${uuid}
    `,
      ),
    )
    .catch((data) =>
      pg.queryAsync(
        // language=PostgreSQL
        sql`
    UPDATE meta_operation SET
        meta_operation_finished = NOW(),
        meta_operation_error = true,
        meta_operation_data = ${JSON.stringify(data)} :: JSONB
    WHERE meta_operation_uuid = ${uuid}
    `,
      ),
    )) as unknown as { meta_operation_uuid: string }[]

  return uuid
}

export const getOperation = (userId: number, uuid: string) =>
  pg
    .queryRowsAsync<OperationRow>(
      // language=PostgreSQL
      sql`
SELECT
    meta_operation_uuid as uuid,
    meta_operation_name as name,
    meta_operation_data as data,
    meta_operation_created as created,
    meta_operation_finished as finished,
    meta_operation_error as error
FROM meta_operation NATURAL JOIN meta_account
WHERE meta_operation_uuid = ${uuid} AND meta_account_user_id = ${userId}
`,
    )
    .then(([data]) => data)
