# Frontend for the Multi Store Player

The app is built with [Vite](https://vite.dev) (`vite.config.mts`) and tested with Vitest and jsdom
(`vitest.config.mts`, which adds the test settings to the Vite config).

Start the development server simply by running

```shell script
yarn start
```

The dev server listens on port 4004. The values the deployment sets (`API_URL`, `FRONTEND_URL`, `NODE_ENV`,
`PREVIEW_ENV`, `SENTRY_RELEASE`) are passed on by the `start` and `build` scripts as `REACT_APP_*` variables, which the
code reads as `import.meta.env.REACT_APP_*` (typed in `src/vite-env.d.ts`). The dev server proxies requests to the
`/api` path to the back end on port 4003 to prevent CORS issues. This is `server.proxy` in `vite.config.mts`.

Other commands:

- `yarn build` type-checks the app without its tests (`tsc -p tsconfig.build.json`), builds into `build/` and copies the result to `packages/back/public`.
- `yarn test` runs the tests once; `yarn test:watch` watches.
- `yarn typecheck` type-checks without building.

## Sentry instrumentation

The front-end initialises `@sentry/browser` at the very top of `src/index.tsx`
(via the side-effect import `src/sentry.ts`). DSN, environment, and release
come from build-time env vars (Vite's `envPrefix` is `REACT_APP_`, so only
variables with that prefix reach the code):

```sh
REACT_APP_SENTRY_DSN=https://…@sentry.io/…
REACT_APP_SENTRY_ENVIRONMENT=production    # optional, defaults to REACT_APP_ENV
REACT_APP_SENTRY_RELEASE=front@abcdef0     # set automatically by the build script from git SHA
```

When `REACT_APP_SENTRY_DSN` is unset (typical for `yarn start`) the SDK
initialises in disabled mode and no events leave the browser.

After a production build, upload source maps so Sentry can resolve stack
traces to original positions:

```sh
SENTRY_AUTH_TOKEN=…  SENTRY_ORG=…  SENTRY_PROJECT=…  yarn build:sourcemaps:upload
```

`build:sourcemaps:upload` is a no-op when `SENTRY_AUTH_TOKEN` is unset, so
local builds don't fail when credentials are missing.

Smoke test: visit `/?sentryTest=1` after a build to throw a synthetic error
tagged `runtime: front`.
