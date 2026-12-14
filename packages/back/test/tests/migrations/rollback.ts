import assert = require('assert')
import fs = require('fs')
import os = require('os')
import path = require('path')
import { test, type TestContext } from 'cascade-test'

import { listMigrations, MIGRATIONS_DIR, runDbmate } from '../../../scripts/migrate'
import { createScratchDatabase, query, schemaSnapshot, type ScratchDatabase } from '../../lib/migrations'

// Every migration's down section undoes its up section. The migrations are applied one at a time. After each, it is
// rolled back, the schema must be the one from before it was applied, and applying it again must work. Extensions
// are left out: migrations create them with IF NOT EXISTS, and a later migration may rely on one an earlier one made.

// Migrations from before the switch to dbmate whose down sections never undid them exactly. db-migrate's test reset
// only ever undid all of them together. Nobody rolls back this far, so they are left as they are; the check makes
// sure the list stays true. Do not add new migrations here: fix the down section instead.
const KNOWN_INEXACT_ROLLBACKS = new Set([
  '20200927174806_remove-store-details-from-artist.sql',
  '20201010211411_drop-unique-constraint-from-artist-name.sql',
  '20210303203049_add-playlist-watch.sql',
  '20210406161159_add-support-for-multiple-playlist-regexes-per-store.sql',
  '20210424205438_add-added-by-for-store-tracks.sql',
  '20210531091140_add-cascades.sql',
  '20210819111548_update-track-released-and-added-scoring.sql',
  '20211227163945_add-user-account-details.sql',
  '20220327074637_make-store-urls-unique.sql',
  '20220617153232_add-track-published-to-scores.sql',
  '20220619090806_create-purchased-cart.sql',
  '20220619115240_make-purchased-views-count-single-artists-and-labels.sql',
  '20231230160417_remove-store-id-artist-id-unique-constraint.sql',
  '20240115181306_add-key-id-to-track-details.sql',
  '20240127182723_add-deleted-to-cart.sql',
  '20240128160102_add-source-details-to-track-details.sql',
])

const withoutExtensions = (snapshot: string) =>
  snapshot
    .split('\n')
    .filter((line) => !line.startsWith('extension '))
    .join('\n')

const describeDifference = (expected: string, actual: string) => {
  const expectedLines = new Set(expected.split('\n'))
  const actualLines = new Set(actual.split('\n'))
  const left = [...actualLines].filter((line) => !expectedLines.has(line)).map((line) => `    left behind: ${line}`)
  const missing = [...expectedLines].filter((line) => !actualLines.has(line)).map((line) => `    missing: ${line}`)
  return [...left, ...missing].slice(0, 10).join('\n')
}

const dbmateOutput = (error: unknown) => (error as { output?: string }).output?.trim() ?? String(error)

// Rolls back the newest migration in the folder and applies it again. Returns what went wrong, if anything.
const rollBackAndReapply = async (databaseUrl: string, migrationsDir: string, before: string) => {
  try {
    await runDbmate(databaseUrl, ['rollback'], { quiet: true, migrationsDir })
  } catch (error) {
    return `rolling back failed: ${dbmateOutput(error)}`
  }
  const after = withoutExtensions(await schemaSnapshot(databaseUrl))
  const problems = after === before ? [] : [`rolling back does not restore the schema:\n${describeDifference(before, after)}`]
  try {
    await runDbmate(databaseUrl, ['migrate'], { quiet: true, migrationsDir })
  } catch (error) {
    problems.push(`applying it again after rolling back failed: ${dbmateOutput(error)}`)
  }
  return problems.join('\n  ')
}

const checkEveryRollback = async (database: ScratchDatabase) => {
  // dbmate applies what is in its folder, so a folder that gains one migration at a time applies them one by one.
  const stepDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fomoplayer-migrations-'))
  const failures: string[] = []
  const exact: string[] = []
  try {
    for (const { file } of listMigrations()) {
      const before = withoutExtensions(await schemaSnapshot(database.url))
      fs.symlinkSync(path.join(MIGRATIONS_DIR, file), path.join(stepDir, file))
      await runDbmate(database.url, ['migrate'], { quiet: true, migrationsDir: stepDir }).catch((error) => {
        throw new Error(`Applying ${file} failed: ${dbmateOutput(error)}`)
      })
      const problem = await rollBackAndReapply(database.url, stepDir, before)
      if (problem && !KNOWN_INEXACT_ROLLBACKS.has(file)) failures.push(`${file}: ${problem}`)
      if (!problem && KNOWN_INEXACT_ROLLBACKS.has(file)) exact.push(file)
      if (problem) {
        // Start the next migration from the schema the migrations build, not from what the rollback left.
        await query(database.url, 'DROP SCHEMA public CASCADE; CREATE SCHEMA public')
        await runDbmate(database.url, ['migrate'], { quiet: true, migrationsDir: stepDir })
      }
    }
  } finally {
    fs.rmSync(stepDir, { recursive: true, force: true })
  }
  return { failures, exact }
}

test({
  // A nested suite's time limit comes from its parent's setup. Checking every migration takes about half a minute.
  setup: async () => ({ timeout: 240000 }),

  'every migration has a version of its own': () => {
    const byVersion = new Map<string, string[]>()
    for (const { version, file } of listMigrations()) byVersion.set(version, [...(byVersion.get(version) ?? []), file])
    const shared = [...byVersion.values()].filter((files) => files.length > 1)
    assert.deepStrictEqual(shared, [], `Migrations share a version: ${shared.map((files) => files.join(' and ')).join('; ')}`)
  },

  'rolling back each migration': {
    setup: async () => {
      const database = await createScratchDatabase()
      return { database, ...(await checkEveryRollback(database)) }
    },
    teardown: async ({ database }: TestContext = {}) => {
      await database?.drop()
    },

    'restores the schema from before it, and the migration applies again': ({ failures }: TestContext) => {
      assert.ok(failures.length === 0, `Down sections that do not undo their migration:\n${failures.join('\n')}`)
    },

    'is inexact only for the migrations listed as known exceptions': ({ exact }: TestContext) => {
      assert.deepStrictEqual(exact, [], 'These now roll back exactly; remove them from KNOWN_INEXACT_ROLLBACKS')
    },
  },
})
