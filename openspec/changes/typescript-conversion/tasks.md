## 0. Foundation (`ts-foundation`, coordinator)

- [x] 0.1 Add `typescript`, `tsx`, `@types/*` packages; `tsconfig.base.json` and a `tsconfig.json` per package; `yarn typecheck` (root and per package)
- [x] 0.2 Switch back-end and CLI scripts (start, start:prod, tests, scripts) and the Dockerfile start to `tsx`
- [x] 0.3 Web app: TypeScript with `react-scripts` (build and Jest); extension: Babel TypeScript preset and `.ts`/`.tsx` in webpack
- [x] 0.4 ESLint parses `.ts`/`.tsx`: nothing to do. CI runs no ESLint; the web app's build lints `.ts`/`.tsx` with `eslint-config-react-app`, which includes the TypeScript parser, and `packages/back/eslint.config.js` only covers migrations, which stay JavaScript
- [x] 0.5 CI runs `yarn typecheck`
- [x] 0.6 Convert one small file per package as a smoke test; full suites green

## 1. Wave 1 (workers)

- [x] 1.1 `ts-shared`: domain types in `packages/shared/types`; convert `packages/shared` except the files the web app bundles
- [x] 1.2 `ts-cli`: convert `packages/cli` (source, MCP server, tests) and add a bin shim
- [x] 1.3 `ts-extension`: convert `packages/browser-extension/src` and its tests

## 2. Wave 2 (workers)

- [x] 2.1 `ts-back-core`: back root files, `config`, `db`, `services`, `scripts`, `jobs`
- [x] 2.2 `ts-back-routes-shared`: `routes/shared/**`
- [x] 2.3 `ts-back-routes`: the rest of `routes/**`
- [x] 2.4 `ts-front-core`: front modules that are not components, contexts, hooks, `index`, `App`, their tests

## 3. Wave 3 (workers)

- [x] 3.1 `ts-front-components-a`: front components A–L
- [x] 3.2 `ts-front-components-b`: front components M–Z
- [x] 3.3 `ts-back-tests`: `test/lib`, `test/tests/**`
- [x] 3.4 `ts-back-browser-tests`: `test/browser/**`

## 4. Finish (`ts-finish`, coordinator)

- [x] 4.1 Turn `allowJs` off in packages with no JavaScript left: only `cli`. `back`, `front`, `shared` and `browser-extension` import the `fomoplayer_shared` config and theme files, which stay JavaScript
- [x] 4.2 CI check that refuses JavaScript sources outside the exceptions
- [x] 4.3 `AGENTS.md` and `docs/` say how to add code in TypeScript
- [ ] 4.4 Full suites, `yarn typecheck`, `yarn build`, extension build and `yarn test:browser` green
- [ ] 4.5 Owner: Railway preview deploy of the integration branch before it goes to `master`
