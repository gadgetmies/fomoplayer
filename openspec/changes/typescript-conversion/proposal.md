## Why

The code base is about 94 000 lines of JavaScript in five packages (`back`,
`front`, `browser-extension`, `cli`, `shared`) and has no type checking.
Track, preview, cart and user data passes between the API, the web app, the
browser extension and the command-line tool, and a renamed or reshaped field is
found only at runtime or by a browser test. Type checking finds every place a
change has to reach, makes refactoring of React components safe, and gives
agents a fast, exact signal between edits.

## What Changes

- TypeScript (`typescript` 5) and a type-check command (`yarn typecheck`) for
  every package, run in CI next to the tests.
- The Node packages (`back`, `cli`, `shared` scripts) run TypeScript files
  through `tsx`, in development, in tests and in production, so there is no
  separate build step for the API.
- The web app builds `.ts`/`.tsx` with its existing `react-scripts` setup; the
  browser extension adds the TypeScript preset to its Babel loader.
- Domain types shared by all packages (tracks, previews, stores, artists,
  labels, carts, follows, users, notifications) live in
  `packages/shared/types`.
- Every source and test file is converted from `.js`/`.jsx` to `.ts`/`.tsx`,
  package by package, in small changes that each keep the whole test suite
  green. The exceptions are files a tool loads as JavaScript, listed in
  `design.md`.
- After the last conversion, CI refuses new `.js` source files outside the
  listed exceptions.

No behaviour changes. Every change in the conversion keeps the API responses,
the database queries and the UI as they are.

## Capabilities

### New Capabilities
- `typescript-codebase`: the code base is TypeScript, type-checked in CI, with
  shared domain types and a fixed list of files that stay JavaScript.

### Modified Capabilities

(none)

## Impact

- All packages; `package.json` scripts; `Dockerfile` and `railway.json` start
  command; `.github/workflows/node.js.yml`; ESLint configuration; `AGENTS.md`
  and `docs/` (how to add code).
- Production start changes from `node index.js` to `node --import tsx
  index.ts`. A Railway preview deployment must be checked before this reaches
  `master`.
