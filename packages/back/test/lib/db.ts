import createPgrm from 'pg-using-bluebird'
import type { Pgrm } from 'pg-using-bluebird'
import type BPromise = require('bluebird')
import type { QueryConfig, QueryResult, QueryResultRow } from 'pg'
import { migrate } from '../../scripts/migrate'

const adminUserSubs = (process.env.ADMIN_USER_SUBS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

// The seeded `testuser` logs in via email/password in local/CI browser tests,
// but admin is matched by OIDC subject (ADMIN_USER_SUBS). Give the test user an
// OIDC identity carrying the configured admin subject so the /admin browser
// tests can reach admin views. Test-only: this never runs in deployed envs.
const seedTestUserAdminOidcIdentity = async (pg: TestPgrm) => {
  const adminSub = adminUserSubs[0]
  if (!adminSub) return
  await pg.queryAsync(
    `INSERT INTO meta_account__authentication_method_details
       (meta_account_user_id, authentication_method_id, meta_account__authentication_method_details_details)
     SELECT email_identity.meta_account_user_id,
            oidc_method.authentication_method_id,
            jsonb_build_object('issuer', 'accounts.google.com', 'subject', $1::text)
     FROM meta_account__authentication_method_details email_identity
       JOIN authentication_method email_method
         ON email_method.authentication_method_id = email_identity.authentication_method_id
        AND email_method.authentication_method_code = 'email'
       JOIN authentication_method oidc_method
         ON oidc_method.authentication_method_code = 'oidc'
     WHERE email_identity.meta_account__authentication_method_details_details ->> 'username' = 'testuser'`,
    [adminSub],
  )
}

const testDatabaseUrl = () => {
  if (!process.env.NODE_ENV || !process.env.DATABASE_URL) {
    throw new Error(
      'NODE_ENV and DATABASE_URL must be set when running the test driver. ' +
        'Invoke via the package.json scripts (e.g. `yarn test`, `yarn ci:test`) ' +
        'so NODE_ENV and .env.<env> are loaded; do not run cascade-test directly.',
    )
  }
  return process.env.DATABASE_URL
}

// Test queries read columns straight off the rows, so the row type defaults to `any` (the library defaults it to
// `unknown`); callers may still pass an explicit row type.
/* eslint-disable @typescript-eslint/no-explicit-any */
export type TestPgrm = Omit<Pgrm, 'queryRowsAsync' | 'queryAsync'> & {
  queryAsync<T extends QueryResultRow = any>(sql: string, values?: any[]): BPromise<QueryResult<T>>
  queryAsync<T extends QueryResultRow = any>(queryConfig: QueryConfig): BPromise<QueryResult<T>>
  queryRowsAsync<T = any>(sql: string, values?: any[]): BPromise<T[]>
  queryRowsAsync<T = any>(queryConfig: QueryConfig): BPromise<T[]>
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export const pg: TestPgrm = createPgrm({
  dbUrl: process.env.DATABASE_URL,
  statementTimeout: process.env.STATEMENT_TIMEOUT,
})

// Starts from an empty schema and applies every migration, so each run also proves that the migrations apply in
// order to an empty database. A migration that fails is named in the output.
export const initDb = async () => {
  const databaseUrl = testDatabaseUrl()
  console.log('Resetting database')
  await pg.queryAsync('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
  console.log('Initializing database')
  await migrate(databaseUrl, { quiet: true })
  await seedTestUserAdminOidcIdentity(pg)
  console.log('Database initialization done')
}
