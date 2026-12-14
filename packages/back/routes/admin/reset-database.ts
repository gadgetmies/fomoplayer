import fomoplayerShared = require('fomoplayer_shared')
import config = require('../../config')
import { isDatabaseResetAllowed } from './database-reset-policy'
import { migrate } from '../../scripts/migrate'

const pg = fomoplayerShared.db.pg
const logger = fomoplayerShared.logger(__filename)

// The migration run connects the way the app's own pg pool does (packages/shared/db/pg.ts): through
// DATABASE_URL_PRIVATE when it is set, with TLS when DATABASE_USE_SSL is set (the migrate script adds the matching
// sslmode). Where those differ from DATABASE_URL (e.g. Railway private networking, where DATABASE_URL is a public
// proxy that requires SSL), migrating through DATABASE_URL would fail after the schema had already been dropped.
const migrationDatabaseUrl = () => (process.env.DATABASE_URL_PRIVATE || process.env.DATABASE_URL) as string

// A human-recognisable name for the environment being reset, used as the
// type-to-confirm token in the UI and re-validated server-side. Derived from
// runtime config/env (never a hard-coded deployment host), so it identifies the
// specific preview the operator is on.
const databaseResetEnvironmentName = () => {
  if (process.env.HEROKU_APP_NAME) return process.env.HEROKU_APP_NAME
  try {
    return new URL(config.apiURL as string).hostname
  } catch {
    return 'preview'
  }
}

const assertResetAllowed = () => {
  if (!isDatabaseResetAllowed(config)) {
    throw new Error('Database reset is only available in preview environments')
  }
}

// Drop and recreate the public schema, then re-run every migration. This yields
// a clean, current schema with no data — the same build a fresh deploy
// produces — rather than relying on down-migrations. Preview only; guarded
// again here as the last line of defence even though the route also checks.
const resetDatabase = async () => {
  assertResetAllowed()
  const environment = databaseResetEnvironmentName()
  logger.warn('Admin-triggered database reset: dropping public schema', { operation: 'resetDatabase', environment })
  await pg.queryAsync('DROP SCHEMA IF EXISTS public CASCADE')
  await pg.queryAsync('CREATE SCHEMA public')
  await pg.queryAsync('GRANT ALL ON SCHEMA public TO CURRENT_USER')

  logger.warn('Admin-triggered database reset: running migrations', { operation: 'resetDatabase', environment })
  // dbmate's output (each migration's name and duration) goes to the platform logs, so progress stays visible.
  try {
    await migrate(migrationDatabaseUrl())
  } catch (e) {
    logger.error('Admin-triggered database reset: migrations failed', {
      operation: 'resetDatabase',
      environment,
      error: (e as Error).message,
    })
    throw e
  }
  logger.warn('Admin-triggered database reset complete: schema rebuilt and migrations applied', {
    operation: 'resetDatabase',
    environment,
  })
}

export { resetDatabase, assertResetAllowed, databaseResetEnvironmentName }
