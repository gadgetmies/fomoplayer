# TypeScript in Fomo Player

New code is TypeScript. During the conversion (`openspec/changes/typescript-conversion`)
`.ts` and `.js` files live side by side: every package has `allowJs`, and
TypeScript infers types from the JavaScript files that are not converted yet.

## How each package runs TypeScript

| Package | Runs `.ts` through | Type-check |
|---|---|---|
| `back` | `tsx` (`node --import tsx`; the test scripts set `NODE_OPTIONS='--import tsx'`) | `yarn workspace fomoplayer_back typecheck` |
| `cli` | `tsx` (`bin/fomoplayer.js` and `bin/mcp.js` register it) | `yarn workspace fomoplayer-cli typecheck` |
| `shared` | whatever loads it (`tsx` in Node; see the exceptions below) | `yarn workspace fomoplayer_shared typecheck` |
| `front` | `react-scripts` (the build fails on a type error) | `yarn workspace fomoplayer_front typecheck` |
| `browser-extension` | Babel's TypeScript preset in webpack | `yarn workspace fomoplayer_browser_extension typecheck` |

`yarn typecheck` at the root checks every package, and CI runs it.

The production image installs with `NODE_ENV=production`, which skips
`devDependencies`, and the web app's build type-checks every file in `src`
(tests included). So `typescript` and every `@types/*` package the web app
needs are in `packages/front` `dependencies`, next to `react-scripts`. Nothing is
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

## Files that stay JavaScript

- `packages/back/migrations/**`: `db-migrate` loads them as `.js`.
- Tool configuration and build scripts: `eslint.config.js`, `eslint-rules/**`,
  `webpack.config.js`, `packages/browser-extension/utils/**`,
  `packages/front/src/setupProxy.js`, `.github/scripts/**`, `cli/bin/*.js`.
- `packages/shared` files the web app's bundle imports (`theme.js`, `config.js`
  and the `config.*.js` files it loads): Create React App does not compile
  TypeScript outside `src`. They get `// @ts-check` and JSDoc types instead.
