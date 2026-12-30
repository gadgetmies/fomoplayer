import assert = require('assert')
import { test, type TestContext } from 'cascade-test'

import { AdoptionRefused, adoptDbMigrateHistory, listMigrations, migrate, runDbmate } from '../../../scripts/migrate'
import { createScratchDatabase, query, schemaSnapshot, type ScratchDatabase } from '../../lib/migrations'

// A database that db-migrate migrated keeps its history in `migrations`. The first run of the migrate script copies
// that history into back_schema_migrations, so no migration runs twice.

// The names db-migrate recorded: its file names with a leading slash. One migration's version changed in the switch.
const dbMigrateNames = () =>
  listMigrations().map(({ file }) =>
    file === '20260523140001_update-beatport-genre-playlist-urls.sql'
      ? '/20260523140000-update-beatport-genre-playlist-urls'
      : `/${file.replace(/^(\d+)_(.+)\.sql$/, '$1-$2')}`,
  )

// Makes a migrated copy of the template look like a database that db-migrate migrated, with the given history.
const asDbMigrateDatabase = async (database: ScratchDatabase, names: string[]) => {
  await query(
    database.url,
    `DROP TABLE back_schema_migrations;
     CREATE TABLE migrations (id SERIAL PRIMARY KEY, name VARCHAR(255) NOT NULL, run_on TIMESTAMP NOT NULL)`,
  )
  await query(database.url, 'INSERT INTO migrations (name, run_on) SELECT unnest($1::text[]), now()', [names])
}

const recordedVersions = async (databaseUrl: string) =>
  (await query<{ version: string }>(databaseUrl, 'SELECT version FROM back_schema_migrations ORDER BY version')).map(
    (row) => row.version,
  )

const historyTableExists = async (databaseUrl: string) =>
  (await query<{ exists: boolean }>(databaseUrl, `SELECT to_regclass('public.back_schema_migrations') IS NOT NULL AS exists`))[0]
    .exists

const appliedFiles = (output: string) => [...output.matchAll(/^Applying: (.+)$/gm)].map((match) => match[1])

const refusal = async (databaseUrl: string) => {
  try {
    await migrate(databaseUrl, { quiet: true })
  } catch (error) {
    return error as Error
  }
  return undefined
}

test({
  setup: async () => {
    const template = await createScratchDatabase()
    await migrate(template.url, { quiet: true })
    return { template, schema: await schemaSnapshot(template.url), timeout: 60000 }
  },
  teardown: async ({ template }: TestContext = {}) => {
    await template?.drop()
  },

  'a database whose history lists every migration': {
    setup: async (parent: TestContext) => {
      const { template } = parent
      const database = await createScratchDatabase(template)
      await asDbMigrateDatabase(database, dbMigrateNames())
      const output = await migrate(database.url, { quiet: true })
      return { ...parent, database, output, versions: await recordedVersions(database.url) }
    },
    teardown: async ({ database }: TestContext = {}) => {
      await database?.drop()
    },

    'records every migration as applied': ({ versions }: TestContext) => {
      assert.deepStrictEqual(
        versions,
        listMigrations().map((migration) => migration.version),
      )
    },

    'records the migration whose version changed under its new version': ({ versions }: TestContext) => {
      assert.ok(versions.includes('20260523140000'))
      assert.ok(versions.includes('20260523140001'))
    },

    'applies no migration': ({ output }: TestContext) => {
      assert.deepStrictEqual(appliedFiles(output), [])
    },

    'leaves the schema as it was': async ({ database, schema }: TestContext) => {
      assert.strictEqual(await schemaSnapshot(database.url), schema)
    },

    'keeps the earlier history': async ({ database }: TestContext) => {
      const [{ count }] = await query<{ count: number }>(database.url, 'SELECT count(*)::int AS count FROM migrations')
      assert.strictEqual(count, listMigrations().length)
    },

    'changes nothing when migrating again': async ({ database }: TestContext) => {
      const output = await migrate(database.url, { quiet: true })
      assert.deepStrictEqual(appliedFiles(output), [])
      assert.deepStrictEqual(
        await recordedVersions(database.url),
        listMigrations().map((migration) => migration.version),
      )
    },
  },

  'a database whose history lists all but the newest migrations': {
    setup: async (parent: TestContext) => {
      const { template } = parent
      const database = await createScratchDatabase(template)
      for (let i = 0; i < 4; i += 1) await runDbmate(database.url, ['rollback'], { quiet: true })
      await asDbMigrateDatabase(database, dbMigrateNames().slice(0, -4))
      const output = await migrate(database.url, { quiet: true })
      return { ...parent, database, output }
    },
    teardown: async ({ database }: TestContext = {}) => {
      await database?.drop()
    },

    'applies only the migrations its history lacks': ({ output }: TestContext) => {
      assert.deepStrictEqual(
        appliedFiles(output),
        listMigrations()
          .slice(-4)
          .map((migration) => migration.file),
      )
    },

    'ends with the same schema and every migration recorded': async ({ database, schema }: TestContext) => {
      assert.strictEqual(await schemaSnapshot(database.url), schema)
      assert.strictEqual((await recordedVersions(database.url)).length, listMigrations().length)
    },
  },

  'a database whose history has a gap': {
    setup: async (parent: TestContext) => {
      const { template } = parent
      const database = await createScratchDatabase(template)
      const names = dbMigrateNames()
      const missing = names[100]
      await asDbMigrateDatabase(
        database,
        names.filter((name) => name !== missing),
      )
      const before = await schemaSnapshot(database.url, { withHistory: true })
      return { ...parent, database, missing, before, error: await refusal(database.url) }
    },
    teardown: async ({ database }: TestContext = {}) => {
      await database?.drop()
    },

    'is refused, naming the missing migration': ({ error, missing }: TestContext) => {
      assert.ok(error instanceof AdoptionRefused, `expected a refusal, got ${error}`)
      assert.match(error.message, new RegExp(missing.slice(1)))
    },

    'is left unchanged': async ({ database, before }: TestContext) => {
      assert.strictEqual(await historyTableExists(database.url), false)
      assert.strictEqual(await schemaSnapshot(database.url, { withHistory: true }), before)
    },
  },

  // Production's history lists the SQL files of two migrations next to, or instead of, the migrations themselves, and a
  // migration that was never committed.
  'a database whose history has production\'s stray entries': {
    setup: async (parent: TestContext) => {
      const { template } = parent
      const withBoth = await createScratchDatabase(template)
      await asDbMigrateDatabase(withBoth, [
        ...dbMigrateNames(),
        '/20210227210535-add-job-runs-up.sql',
        '/20210227130031-add-beatport-watches-up.sql',
        '/20210619094315-init',
      ])
      const log: string[] = []
      await adoptDbMigrateHistory(withBoth.url, (line) => log.push(line))
      const withBothOutput = await migrate(withBoth.url, { quiet: true })

      const filesOnly = await createScratchDatabase(template)
      await asDbMigrateDatabase(filesOnly, [
        ...dbMigrateNames().filter(
          (name) => name !== '/20210227210535-add-job-runs' && name !== '/20210227130031-add-beatport-watches',
        ),
        '/20210227210535-add-job-runs-up.sql',
        '/20210227130031-add-beatport-watches-up.sql',
      ])
      const filesOnlyOutput = await migrate(filesOnly.url, { quiet: true })
      return { ...parent, withBoth, withBothOutput, log, filesOnly, filesOnlyOutput }
    },
    teardown: async ({ withBoth, filesOnly }: TestContext = {}) => {
      await withBoth?.drop()
      await filesOnly?.drop()
    },

    'is adopted, recording every migration and applying none': async ({ withBoth, withBothOutput }: TestContext) => {
      assert.deepStrictEqual(
        await recordedVersions(withBoth.url),
        listMigrations().map((migration) => migration.version),
      )
      assert.deepStrictEqual(appliedFiles(withBothOutput), [])
    },

    'names the skipped entry in the log': ({ log }: TestContext) => {
      assert.ok(
        log.some((line: string) => /skipped .*20210619094315-init/.test(line)),
        `expected a line naming the skipped entry, got ${JSON.stringify(log)}`,
      )
    },

    'counts an -up.sql entry as its migration': async ({ filesOnly, filesOnlyOutput, schema }: TestContext) => {
      assert.deepStrictEqual(
        await recordedVersions(filesOnly.url),
        listMigrations().map((migration) => migration.version),
      )
      assert.deepStrictEqual(appliedFiles(filesOnlyOutput), [])
      assert.strictEqual(await schemaSnapshot(filesOnly.url), schema)
    },
  },

  'a database whose history names an unknown migration': {
    setup: async (parent: TestContext) => {
      const { template } = parent
      const database = await createScratchDatabase(template)
      await asDbMigrateDatabase(database, [...dbMigrateNames(), '/20990101000000-not-a-migration'])
      return { ...parent, database, error: await refusal(database.url) }
    },
    teardown: async ({ database }: TestContext = {}) => {
      await database?.drop()
    },

    'is refused, naming the unknown migration': async ({ database, error }: TestContext) => {
      assert.ok(error instanceof AdoptionRefused, `expected a refusal, got ${error}`)
      assert.match(error.message, /20990101000000-not-a-migration/)
      assert.strictEqual(await historyTableExists(database.url), false)
    },
  },
})
