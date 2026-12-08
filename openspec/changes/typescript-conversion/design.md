## Context

Baseline on `master` at 9ea1d53: back-end API tests 792/792, front-end Jest
166/166, browser-extension and CLI suites green. Node is 22 (`engines`), the
back end and CLI are CommonJS, the web app is Create React App 5, the extension
is webpack 5 with Babel 8.

## Decisions

### 1. Convert files directly, skip a JSDoc stage

An earlier suggestion was to add `// @ts-check` and JSDoc types first. With
`allowJs`, `.ts` files and `.js` files live side by side, and TypeScript infers
types from the `.js` files that are not converted yet. So a file can go
straight from `.js` to `.ts` and a JSDoc stage would be written only to be
thrown away. The part of that suggestion that is kept is to write the shared
domain types early (wave 1), so later conversions use them instead of `any`.

### 2. Node packages run `.ts` through `tsx`

Node 22's built-in type stripping does not resolve `require('./x')` to `x.ts`,
so every importer would have to change in the same commit. `tsx` resolves
extension-less imports, compiles `import`/`export` in `.ts` files to CommonJS
(so `__dirname`, `require.main` and `require` of `.js` files keep working),
and supports `import x = require('./x')` and `export =`. It is used everywhere
the back end and CLI run: `start`, `start:prod`, the test scripts, the
migration scripts that load app modules, and the CLI's bin shim. `tsx` is a
runtime dependency of `back` and `cli`. There is no compile step: `tsc` only
type-checks (`noEmit`).

### 3. Keep each module's export shape while converting

A converted module keeps the value JavaScript callers get from `require`:

| Before | After |
|---|---|
| `module.exports = { a, b }` / `module.exports.a = …` | `export const a = …` / `export { a, b }` |
| `module.exports = fn` (or a router, class, config object) | `export = fn` (attach extras with `Object.assign` or a `namespace`) |
| `const x = require('./x')` of a value-exporting module | `import x = require('./x')` |
| `const { a } = require('./x')` | `import { a } from './x'` |
| packages | `import x from 'pkg'` / `import * as x from 'pkg'` (`esModuleInterop`) |

No `export default` in Node packages unless every importer is already
TypeScript, because a JavaScript `require` would get `{ default }`.

### 4. Compiler settings

`tsconfig.base.json` at the root: `strict: true`, `noEmit`, `allowJs`,
`checkJs: false`, `esModuleInterop`, `resolveJsonModule`, `skipLibCheck`,
`isolatedModules`, `target: ES2022`. Node packages use
`module`/`moduleResolution: node16`-family settings that accept extension-less
relative imports in CommonJS-format files; the web app and extension use
`moduleResolution: bundler` and `jsx: react-jsx`.

Typing rules for converted code:
- Use the domain types from `fomoplayer_shared/types` for API and database rows.
- `any` is allowed where a value's shape is genuinely unknown (third-party
  payloads, scraped HTML), as `unknown` or with a comment saying why. No
  `@ts-ignore`; a `@ts-expect-error` needs a reason on the same line.
- No runtime change: no renamed fields, no changed SQL, no reordered side
  effects. A bug the types reveal is noted in the change's summary and fixed in
  its own commit, separately from the conversion.

### 5. Files that stay JavaScript

- `packages/back/migrations/**`: `db-migrate` loads them as `.js`; they run
  once and never change.
- Tool configuration loaded by its tool: `eslint.config.js`, `eslint-rules/**`,
  `webpack.config.js`, `utils/*.js` build scripts of the extension,
  `packages/front/src/setupProxy.js` (the CRA dev server requires it).
- `packages/shared` files that the web app's bundle loads at runtime
  (`theme.js`, `config*.js` and what they require): Create React App does not
  compile TypeScript outside `src`. They get `// @ts-check`, JSDoc types and a
  `.d.ts` where needed so they are still type-checked.
- Fixtures (`*.json`, SQL files) are not code.

### 6. Work split and order

Each change below is its own branch and git worktree. Changes branch off the
integration branch (`claude/bold-brown-u87k9j`) after the previous wave has
merged, not off `master`, because they depend on the foundation. The
coordinator reviews each one, merges the integration branch into it, runs the
full suites, and merges it into the integration branch with `--no-ff`.
`master` receives the integration branch only through a pull request the owner
approves.

| Wave | Change | Scope | Owner |
|---|---|---|---|
| 0 | `ts-foundation` | tooling, scripts, CI, runtime switch, one converted file per package | coordinator |
| 1 | `ts-shared` | `packages/shared` + `packages/shared/types` | worker |
| 1 | `ts-cli` | `packages/cli` | worker |
| 1 | `ts-extension` | `packages/browser-extension/src` and tests | worker |
| 2 | `ts-back-core` | back root files, `config`, `db`, `services`, `scripts`, `jobs` | worker |
| 2 | `ts-back-routes-shared` | `routes/shared/**` | worker |
| 2 | `ts-back-routes` | the rest of `routes/**` | worker |
| 2 | `ts-front-core` | front modules that are not components, contexts, hooks, `index`, `App` and their tests | worker |
| 3 | `ts-front-components` | the remaining front components (two workers, split alphabetically) | worker |
| 3 | `ts-back-tests` | `test/lib`, `test/tests/**` | worker |
| 3 | `ts-back-browser-tests` | `test/browser/**` | worker |
| 4 | `ts-finish` | `allowJs` off where possible, CI check against new `.js`, docs | coordinator |

Workers run on a smaller model; the coordinator reviews every diff before it
merges. Up to four workers run at once. Each back-end worker uses its own test
database (`DATABASE_URL` override) so suites can run in parallel.

### 7. Verification per change

During the work: `yarn typecheck` for the package and the tests of the touched
area. Before merge: the package's whole suite (`yarn test` for the back end,
the front-end Jest suite, the extension and CLI suites), `yarn typecheck` for
all packages, and for front-end and extension changes a production build
(`yarn build`, extension `build:chrome`). Browser tests (`yarn test:browser`)
run before the integration branch is offered for `master`.

## Risks

- **Production start command.** `tsx` at runtime adds start-up compile time
  (cached) and a dependency on it. Mitigation: a Railway preview deploy before
  merging to `master`; falling back is reverting one script.
- **Create React App and TypeScript 5.** `react-scripts` 5 declares a peer
  range up to TypeScript 4. The foundation change checks that `yarn build` and
  the Jest suite pass with TypeScript 5 before anything else is converted; if
  they do not, the web app pins TypeScript 4.9 in its own workspace.
- **Export-shape mistakes** break JavaScript callers at runtime only. The
  back-end API suite covers routes end to end, and each worker must keep the
  shapes in decision 3.
- **Merge conflicts** with work landing on `master` meanwhile. Waves are short,
  and the integration branch merges `master` before each wave.
