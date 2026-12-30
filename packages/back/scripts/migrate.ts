#!/usr/bin/env node

// Applies the back end's database migrations (db/migrations/*.sql) with dbmate.
//
// The back end's history is kept in back_schema_migrations, so other services sharing the database can keep their
// own. A database that db-migrate migrated keeps its history in `migrations`; the first run copies that history into
// back_schema_migrations, so no migration runs twice. dbmate prints the name of each migration it applies and how long
// it took, never its SQL.
//
// Usage: node --import tsx scripts/migrate.ts   (reads DATABASE_URL and DATABASE_USE_SSL)

import { spawn } from 'child_process'
import fs = require('fs')
import path = require('path')
import { Client } from 'pg'

export const MIGRATIONS_TABLE = 'back_schema_migrations'
export const MIGRATIONS_DIR = path.resolve(__dirname, '..', 'db', 'migrations')

// dbmate's --migration-lock takes this PostgreSQL advisory lock. Adoption takes it too, so it never runs while dbmate
// or another adoption is migrating the same database.
const DBMATE_LOCK_KEY = 48372615

// db-migrate's history names the migrations it ran by their file names, without the extension.
const DB_MIGRATE_TABLE = 'migrations'
// The one migration whose version changed in the switch: it shared its version with another one.
const RENAMED_FROM: Record<string, string> = {
  '20260523140001': '20260523140000-update-beatport-genre-playlist-urls',
}

export interface Migration {
  version: string
  file: string
  dbMigrateName: string
}

export const listMigrations = (dir = MIGRATIONS_DIR): Migration[] =>
  fs
    .readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .sort()
    .map((file) => {
      const match = file.match(/^(\d+)_(.+)\.sql$/)
      if (!match) throw new Error(`migrate: ${file} is not named <version>_<description>.sql`)
      const [, version, description] = match
      return { version, file, dbMigrateName: RENAMED_FROM[version] ?? `${version}-${description}` }
    })

// The URL dbmate connects with. dbmate's PostgreSQL driver turns TLS on unless the URL says otherwise, while the app
// uses TLS only when DATABASE_USE_SSL is set; an sslmode in the URL is left as it is.
export const dbmateDatabaseUrl = (databaseUrl: string, useSsl = Boolean(process.env.DATABASE_USE_SSL)) => {
  const url = new URL(databaseUrl)
  if (!url.searchParams.has('sslmode')) url.searchParams.set('sslmode', useSsl ? 'require' : 'disable')
  return url.toString()
}

const clientSsl = () =>
  Boolean(process.env.DATABASE_USE_SSL)
    ? { rejectUnauthorized: !Boolean(process.env.DATABASE_SELF_SIGNED_CERT) }
    : false

export class AdoptionRefused extends Error {}

// Entries in production's db-migrate history that name no migration file. Each stands for the migration named here,
// or for none (null): it is then skipped and named in the log. Any other unknown entry still refuses adoption.
export const STRAY_HISTORY_ENTRIES: Record<string, string | null> = {
  // The SQL files of these two migrations were also recorded under their own names, in 2021.
  '20210227210535-add-job-runs-up.sql': '20210227210535-add-job-runs',
  '20210227130031-add-beatport-watches-up.sql': '20210227130031-add-beatport-watches',
  // A migration that was run in production but never committed.
  '20210619094315-init': null,
}

export interface AdoptionPlan {
  versions: string[]
  skipped: string[]
}

// Plans the copy of db-migrate's history: the versions to record, or why the history cannot be adopted.
export const planAdoption = (recordedNames: string[], migrations: Migration[] = listMigrations()): AdoptionPlan => {
  const byName = new Map(migrations.map((migration) => [migration.dbMigrateName, migration]))
  const stripped = recordedNames.map((name) => name.replace(/^\//, ''))
  const skipped = stripped.filter((name) => STRAY_HISTORY_ENTRIES[name] === null)
  const names = stripped
    .filter((name) => STRAY_HISTORY_ENTRIES[name] !== null)
    .map((name) => STRAY_HISTORY_ENTRIES[name] ?? name)
  const unknown = names.filter((name) => !byName.has(name))
  if (unknown.length > 0) {
    throw new AdoptionRefused(
      `migrate: db-migrate's history lists migrations that are not in db/migrations: ${unknown.join(', ')}`,
    )
  }
  const recorded = new Set(names)
  const newest = migrations.reduce((last, migration, index) => (recorded.has(migration.dbMigrateName) ? index : last), -1)
  const missing = migrations.slice(0, newest + 1).filter((migration) => !recorded.has(migration.dbMigrateName))
  if (missing.length > 0) {
    throw new AdoptionRefused(
      `migrate: db-migrate's history lacks migrations older than the newest one it lists, so it cannot be adopted. ` +
        `Apply these with the previous release first: ${missing.map((m) => m.dbMigrateName).join(', ')}`,
    )
  }
  return { versions: migrations.slice(0, newest + 1).map((migration) => migration.version), skipped }
}

// Copies db-migrate's history into back_schema_migrations. Does nothing when back_schema_migrations exists or
// db-migrate never ran. Returns the number of migrations recorded.
export const adoptDbMigrateHistory = async (databaseUrl: string, log: (line: string) => void = console.log) => {
  const client = new Client({ connectionString: databaseUrl, ssl: clientSsl() })
  await client.connect()
  try {
    await client.query('BEGIN')
    // Wait as long as dbmate waits for its lock (--migration-lock-timeout), then give up.
    await client.query(`SET LOCAL lock_timeout = '5min'`)
    await client.query('SELECT pg_advisory_xact_lock($1)', [DBMATE_LOCK_KEY])
    const {
      rows: [tables],
    } = await client.query<{ adopted: string | null; dbMigrate: string | null }>(
      `SELECT to_regclass($1) AS adopted, to_regclass($2) AS "dbMigrate"`,
      [`public.${MIGRATIONS_TABLE}`, `public.${DB_MIGRATE_TABLE}`],
    )
    if (tables.adopted !== null || tables.dbMigrate === null) {
      await client.query('COMMIT')
      return 0
    }
    const { rows } = await client.query<{ name: string }>(`SELECT name FROM public.${DB_MIGRATE_TABLE}`)
    const { versions, skipped } = planAdoption(rows.map((row) => row.name))
    // The layout dbmate creates for its history table.
    await client.query(`CREATE TABLE public.${MIGRATIONS_TABLE} (version varchar PRIMARY KEY)`)
    await client.query(`INSERT INTO public.${MIGRATIONS_TABLE} (version) SELECT unnest($1::varchar[])`, [versions])
    await client.query('COMMIT')
    if (skipped.length > 0) {
      log(`migrate: skipped db-migrate history entries that name no migration: ${skipped.join(', ')}`)
    }
    log(`migrate: recorded the ${versions.length} migrations from db-migrate's history in ${MIGRATIONS_TABLE}`)
    return versions.length
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    await client.end()
  }
}

const dbmateBinary = () => require.resolve(`@dbmate/${process.platform}-${process.arch}/bin/dbmate`)

export interface DbmateOptions {
  // Collect dbmate's output instead of passing it on. It is returned, and its last lines (which name the migration
  // that failed) are put in the error if dbmate fails.
  quiet?: boolean
  // Another folder of migrations, for tests.
  migrationsDir?: string
}

export class DbmateFailed extends Error {
  constructor(
    message: string,
    readonly output: string,
  ) {
    super(message)
  }
}

// Runs a dbmate command (such as `migrate` or `rollback`) on the back end's migrations and history table.
export const runDbmate = (
  databaseUrl: string,
  command: string[],
  { quiet = false, migrationsDir = MIGRATIONS_DIR }: DbmateOptions = {},
) =>
  new Promise<string>((resolve, reject) => {
    const args = [
      '--migrations-dir',
      migrationsDir,
      '--migrations-table',
      `public.${MIGRATIONS_TABLE}`,
      '--no-dump-schema',
      ...command,
    ]
    // The URL goes in the environment, not the arguments, so it never shows in a process list.
    const child = spawn(dbmateBinary(), args, {
      env: { ...process.env, DATABASE_URL: dbmateDatabaseUrl(databaseUrl) },
      stdio: ['ignore', quiet ? 'pipe' : 'inherit', quiet ? 'pipe' : 'inherit'],
    })
    let output = ''
    child.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString()))
    child.stderr?.on('data', (chunk: Buffer) => (output += chunk.toString()))
    child.on('error', (error) => reject(new DbmateFailed(`migrate: could not run dbmate: ${error.message}`, output)))
    child.on('close', (code) => {
      if (code === 0) return resolve(output)
      const lastLines = quiet ? `:\n${output.trim().split('\n').slice(-5).join('\n')}` : ''
      reject(new DbmateFailed(`migrate: dbmate ${command.join(' ')} failed (exit ${code})${lastLines}`, output))
    })
  })

// Adopts db-migrate's history if needed, then applies every pending migration. Waits for the database to accept
// connections, and for any other migration run on the same database to finish.
export const migrate = async (databaseUrl: string, { quiet = false }: DbmateOptions = {}) => {
  // Adoption connects before dbmate migrates, so wait for the database first.
  await runDbmate(databaseUrl, ['wait'], { quiet: true })
  await adoptDbMigrateHistory(databaseUrl, quiet ? () => undefined : console.log)
  return runDbmate(databaseUrl, ['--migration-lock', '--wait', 'migrate'], { quiet })
}

if (require.main === module) {
  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) {
    console.error('migrate: DATABASE_URL is not set')
    process.exit(1)
  }
  migrate(databaseUrl).catch((error: Error) => {
    console.error(error.message)
    process.exit(1)
  })
}
