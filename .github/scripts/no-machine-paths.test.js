'use strict'
// Tracked files must not name a path on one person's machine: such paths break on
// every other checkout (an MCP server path once pointed at an old worktree).
// Refer to files relative to the repository root instead.
const { test } = require('node:test')
const assert = require('node:assert')
const { execFileSync } = require('node:child_process')
const path = require('node:path')

const root = path.resolve(__dirname, '../..')

// Home directories on macOS and Linux, and home-relative project folders.
// GitHub's runner home and captured third-party fixtures are not ours.
const MACHINE_PATH = String.raw`/Users/[A-Za-z]|/home/(?!runner/)[a-z]|~/(Documents|Projects|Code)/`
const EXCLUDED = [':!packages/back/test/fixtures', ':!.github/scripts/no-machine-paths.test.js']

test('no tracked file names a path on a particular machine', () => {
  let found = ''
  try {
    found = execFileSync('git', ['grep', '-n', '-I', '-P', MACHINE_PATH, '--', '.', ...EXCLUDED], {
      cwd: root,
      encoding: 'utf8',
    })
  } catch (err) {
    if (err.status !== 1) throw err // 1 = no match
  }
  assert.strictEqual(found, '', `Use a path relative to the repository root instead of:\n${found}`)
})
