import assert = require('assert')
import { spawn } from 'child_process'
import path = require('path')
import { test, type TestContext } from 'cascade-test'

import { listMigrations, runDbmate } from '../../../scripts/migrate'
import { createScratchDatabase, query, type ScratchDatabase } from '../../lib/migrations'

// Two deploys that start migrating the same database at once wait for each other, and each migration is applied once.

const MIGRATE_SCRIPT = path.resolve(__dirname, '../../../scripts/migrate.ts')

const runMigrateScript = (databaseUrl: string) =>
  new Promise<{ code: number | null; output: string }>((resolve) => {
    const child = spawn(process.execPath, ['--import', 'tsx', MIGRATE_SCRIPT], {
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()))
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()))
    child.on('close', (code) => resolve({ code, output }))
  })

const runTwoTogether = async (database: ScratchDatabase) => {
  const runs = await Promise.all([runMigrateScript(database.url), runMigrateScript(database.url)])
  const applied = runs.flatMap((run) => [...run.output.matchAll(/^Applied: (.+?) in /gm)].map((match) => match[1]))
  const [{ count }] = await query<{ count: number }>(
    database.url,
    'SELECT count(*)::int AS count FROM back_schema_migrations',
  )
  return { runs, applied, recorded: count }
}

const assertBothSucceeded = (runs: { code: number | null; output: string }[]) => {
  for (const run of runs) assert.strictEqual(run.code, 0, run.output)
}

test({
  setup: async () => ({ timeout: 60000 }),

  'two runs on an empty database': {
    setup: async () => {
      const database = await createScratchDatabase()
      return { database, ...(await runTwoTogether(database)) }
    },
    teardown: async ({ database }: TestContext = {}) => {
      await database?.drop()
    },

    'both succeed': ({ runs }: TestContext) => assertBothSucceeded(runs),

    'apply each migration once between them': ({ applied, recorded }: TestContext) => {
      assert.deepStrictEqual(
        [...applied].sort(),
        listMigrations().map((migration) => migration.file),
      )
      assert.strictEqual(recorded, listMigrations().length)
    },
  },

  'two runs on a database that db-migrate migrated': {
    setup: async () => {
      const database = await createScratchDatabase()
      await runDbmate(database.url, ['migrate'], { quiet: true })
      await runDbmate(database.url, ['rollback'], { quiet: true })
      const names = listMigrations()
        .slice(0, -1)
        .map(({ file }) =>
          file === '20260523140001_update-beatport-genre-playlist-urls.sql'
            ? '/20260523140000-update-beatport-genre-playlist-urls'
            : `/${file.replace(/^(\d+)_(.+)\.sql$/, '$1-$2')}`,
        )
      await query(
        database.url,
        `DROP TABLE back_schema_migrations;
         CREATE TABLE migrations (id SERIAL PRIMARY KEY, name VARCHAR(255) NOT NULL, run_on TIMESTAMP NOT NULL)`,
      )
      await query(database.url, 'INSERT INTO migrations (name, run_on) SELECT unnest($1::text[]), now()', [names])
      return { database, ...(await runTwoTogether(database)) }
    },
    teardown: async ({ database }: TestContext = {}) => {
      await database?.drop()
    },

    'both succeed': ({ runs }: TestContext) => assertBothSucceeded(runs),

    'adopt the history once and apply the missing migration once': ({ runs, applied, recorded }: TestContext) => {
      const adoptions = runs.filter((run: { output: string }) => /recorded the \d+ migrations/.test(run.output))
      assert.strictEqual(adoptions.length, 1)
      assert.deepStrictEqual(applied, [listMigrations().at(-1)?.file])
      assert.strictEqual(recorded, listMigrations().length)
    },
  },
})
