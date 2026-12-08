'use strict'
// The packages are TypeScript (see docs/typescript.md). A new source file in packages/ is written in TypeScript;
// JavaScript stays only where a tool loads the file itself, listed below with the reason.
const { test } = require('node:test')
const assert = require('node:assert')
const { execFileSync } = require('node:child_process')
const path = require('node:path')

const root = path.resolve(__dirname, '../..')

// Paths (exact) or directory prefixes (ending in /) that stay JavaScript.
const ALLOWED = [
  // Database migrations are loaded by db-migrate, which does not run TypeScript.
  'packages/back/migrations/',
  // Tool configuration and lint rules, loaded by ESLint, Babel, webpack and Create React App.
  'packages/back/eslint.config.js',
  'packages/back/eslint-rules/',
  'packages/front/babel.config.js',
  'packages/front/babel-plugin-macros.config.js',
  'packages/front/src/setupProxy.js',
  'packages/browser-extension/webpack.config.js',
  'packages/browser-extension/utils/',
  // Build scripts run with plain node.
  'packages/front/scripts/upload-sourcemaps.js',
  // A standalone Playwright spec that no test command runs.
  'packages/front/demo/launch_message.spec.js',
  // The Safari app wrapper's page script, copied into the Xcode project as is.
  'packages/browser-extension/Fomo Player/',
  // npm bin entries: plain node shims that register tsx and load the TypeScript source.
  'packages/cli/bin/fomoplayer.js',
  'packages/cli/bin/mcp.js',
  // Read by Create React App and the front-end dev server, which compile TypeScript only inside packages/front/src.
  'packages/shared/config.js',
  'packages/shared/config.ci.js',
  'packages/shared/config.development.js',
  'packages/shared/config.production.js',
  'packages/shared/config.test.js',
  'packages/shared/get-frontend-port.js',
  'packages/shared/resolveServiceURL.js',
  'packages/shared/theme.js',
]

const isAllowed = (file) => ALLOWED.some((entry) => (entry.endsWith('/') ? file.startsWith(entry) : file === entry))

test('no new JavaScript source file in the packages', () => {
  const files = execFileSync(
    'git',
    ['ls-files', '--', 'packages/**/*.js', 'packages/**/*.jsx', 'packages/**/*.mjs', 'packages/**/*.cjs'],
    {
      cwd: root,
      encoding: 'utf8',
    },
  )
    .split('\n')
    .filter(Boolean)
  const unexpected = files.filter((file) => !isAllowed(file))
  assert.deepStrictEqual(
    unexpected,
    [],
    `Write these in TypeScript (.ts/.tsx), or add them to ALLOWED in this file with the reason they stay JavaScript:\n${unexpected.join('\n')}`,
  )
})

test('every allowed entry still exists', () => {
  const tracked = execFileSync('git', ['ls-files', '--', 'packages'], { cwd: root, encoding: 'utf8' }).split('\n')
  const stale = ALLOWED.filter(
    (entry) => !tracked.some((file) => (entry.endsWith('/') ? file.startsWith(entry) : file === entry)),
  )
  assert.deepStrictEqual(
    stale,
    [],
    `Remove these entries from ALLOWED; no tracked file matches them:\n${stale.join('\n')}`,
  )
})
