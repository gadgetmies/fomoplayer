# TypeScript in Fomo Player

The packages are TypeScript, and new code is TypeScript. JavaScript stays only in
the files listed under "Files that stay JavaScript"; CI fails when another
JavaScript file appears in `packages/` (`.github/scripts/no-new-javascript.test.js`).
`allowJs` stays on for the JavaScript files that remain.

## How each package runs TypeScript

| Package | Runs `.ts` through | Type-check |
|---|---|---|
| `back` | `tsx` (`node --import tsx`; the test scripts set `NODE_OPTIONS='--import tsx'`) | `yarn workspace fomoplayer_back typecheck` |
| `cli` | `tsx` (`bin/fomoplayer.js` and `bin/fomo-mcp-server.js` register it) | `yarn workspace fomoplayer-cli typecheck` |
| `shared` | whatever loads it (`tsx` in Node; see the exceptions below) | `yarn workspace fomoplayer_shared typecheck` |
| `front` | Vite (esbuild/Oxc strips the types; `yarn build` runs `tsc -p tsconfig.build.json` first, so a type error fails the build) | `yarn workspace fomoplayer_front typecheck` |
| `browser-extension` | esbuild (`esbuild-loader`) in webpack; the build scripts (`webpack.config.ts`, `utils/*.ts`) run through `node --import tsx` | `yarn workspace fomoplayer_browser_extension typecheck` (checks `src` and the build scripts) |

`yarn typecheck` at the root checks every package, and CI runs it.

The production image installs with `NODE_ENV=production`, which skips
`devDependencies`, and the web app's build type-checks `src` with `tsc -p tsconfig.build.json` before Vite
bundles. So `typescript` and every `@types/*` package the web app needs are in `packages/front` `dependencies`,
next to `vite` and `@vitejs/plugin-react`. Vitest and jsdom are `devDependencies`, so the build leaves them out:
`tsconfig.build.json` skips the `*.test.ts(x)` files and Vitest's global types, and the test settings are in
`vitest.config.mts`, apart from `vite.config.mts`, which the build loads. `yarn typecheck` (`tsc -p .`) still checks
the tests. Nothing is
compiled to an output directory: `tsc` only checks (`noEmit`).

## Converting a file

1. `git mv x.js x.ts` (`.jsx` → `.tsx`; a front file that contains JSX becomes
   `.tsx`). Keep the git rename so history follows the file.
2. Replace `require`/`module.exports` with `import`/`export`, keeping what
   JavaScript callers get from `require` (they still `require` the file without
   an extension and must keep working):

   | Before | After |
   |---|---|
   | `module.exports = { a, b }`, `module.exports.a = …`, `exports.a = …` | `export const a = …` / `export { a, b }` |
   | `module.exports = value` (a function, router, class, config object) | `export = value` (attach extra properties with `Object.assign` or a `namespace`) |
   | `const x = require('./x')` where `./x` does `module.exports = value` | `import x = require('./x')` |
   | `const { a } = require('./x')` | `import { a } from './x'` |
   | `const x = require('pkg')` | `import x from 'pkg'` or `import * as x from 'pkg'` (whichever type-checks) |
   | `require('./side-effect')` | `import './side-effect'` |

   Do not use `export default` in `back`, `cli` or `shared`: a JavaScript
   `require` of that file would get `{ default }`. In `front` and
   `browser-extension`, which are bundled, keep the existing `export default`.
3. Keep `require` inside a function body where the original loads lazily (to
   avoid a cycle or a slow start); type it with
   `const x: typeof import('./x') = require('./x')`.
4. Add types:
   - Function parameters and return types of exported functions.
   - Data that crosses packages (tracks, previews, stores, carts, users …):
     use `fomoplayer_shared/types` once it exists; until then a local
     `interface` next to the code.
   - Database rows: an `interface` for the columns the query selects.
   - React props: an `interface <Component>Props`; class components
     `React.Component<Props, State>`.
   - `unknown` (narrowed before use) for data whose shape you do not know;
     `any` only with a comment saying why. Never `@ts-ignore`; a
     `@ts-expect-error` needs a reason on the same line.
5. Change no behaviour: no renamed fields, no changed SQL, no reordered side
   effects, no "while I am here" fixes. If the types show a bug, leave the code
   as it is, add a `// TODO(types):` comment, and report it.
6. Update anything that names the file with its extension: `package.json`
   scripts, workflows, docs, test `--regex` arguments, `spawn('node', ['x.js'])`.

## Pitfalls of running TypeScript through tsx

- **Imports run before the rest of the file.** tsx (esbuild) moves every ES
  `import … from` to the top of the compiled file, the way ES modules work, but
  keeps `import x = require(…)` where it is. A file that must run code before a
  module loads (a test that calls `shared.interceptors.<store>.init()` before
  loading the routes it mocks) imports those later modules with
  `import xModule = require('…')` and destructures them, with a comment saying why.
- **Browser callbacks lose their helper.** tsx compiles with esbuild's
  `keepNames`, which wraps named functions inside a function in a `__name(…)`
  call. A callback passed to Playwright's `page.evaluate` or `waitForFunction`
  runs in the browser, where `__name` does not exist. Every context the browser
  tests open (`test/lib/setup.ts`) defines a no-op `__name` with an init script;
  a new context needs the same.

## Tests

- API tests (`packages/back/test/tests`), helpers (`test/lib`) and browser tests
  (`test/browser`) are `.ts`. cascade-test runs each file with `--import tsx`.
- `packages/back/types/cascade-test.d.ts` types a handler's context as `any`:
  the context is whatever the suite's `setup` returned. Annotate it where that
  helps.
- Demo test pairs are `<feature>-local.ts` and `<feature>-preview.ts`. The PR
  demo workflows find the test a PR body names with either extension, so a body
  written before the conversion still works.

## Files that stay JavaScript

The list `.github/scripts/no-new-javascript.test.js` checks is the full one, each
with its reason. In short:

- `packages/back/migrations/**`: `db-migrate` loads them as `.js`.
- Build scripts: `.github/scripts/**`, `cli/bin/*.js`.

The `packages/shared` files (`config.ts`, `config.*.ts`, `resolveServiceURL.ts`, `theme.ts`) used to be JavaScript
because Create React App compiled TypeScript only inside `packages/front/src`. Vite compiles them like any other
file, so they are TypeScript. Two things to know:

- The CommonJS forms (`export = value`, `import x = require('y')`) keep `require('fomoplayer_shared/config')(env)`
  working for the back end and the extension's webpack config, but Vite's compiler only knows ES modules.
  `packages/front/vite.config.mts` has a small plugin that rewrites those two statements to their ES form for the
  files directly in `packages/shared`, and the front `tsconfig.json` uses `"module": "preserve"` so `tsc` accepts them.
- Those files read `process.env`; the same plugin makes the bundle read `import.meta.env` instead (so only
  `REACT_APP_*` values exist there). Node callers (back end, extension build) need `tsx` to `require` them
  (`node --import tsx`).

The front-end's own scripts (`scripts/upload-sourcemaps.ts`) run with `node --import tsx`.

## Lint

`yarn lint` runs ESLint from the root with `eslint.config.ts` (ESLint loads the
TypeScript config through `jiti`) and `eslint-rules/*.ts`. The config applies the
migration `console.log` rule to the JavaScript migrations and a
`eslint-config-react-app`-style rule set (typescript-eslint, react-hooks) to
`packages/front/src/**/*.{ts,tsx}`.
