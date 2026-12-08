# Configuration policy: no deployment domains in source code

A hostname or URL that changes between deployments (production, PR preview,
staging, self-hosted) comes from configuration: environment variables, the
`fomoplayer_shared/config` loader (`packages/shared/config.ts`), or settings the
user stores in their profile or in extension storage. Before adding a URL, ask:
would this break if Fomo Player were deployed at a different host? If yes, read
it from configuration.

## Where each package reads its URLs

- **Backend:** `frontendURL`, `apiURL` and `apiOrigin` exported by
  `packages/back/config.ts`, which builds them from `fomoplayer_shared/config`.
- **Front-end:** `packages/front/src/config.ts` (`serviceURL`, `apiURL`), built
  from `fomoplayer_shared/config`. The `start` and `build` scripts in
  `packages/front/package.json` pass `FRONTEND_URL` and `API_URL` to Vite
  as `REACT_APP_FRONTEND_URL` and `REACT_APP_API_URL` (`envPrefix` in
  `packages/front/vite.config.mts`); the code reads them as `import.meta.env.REACT_APP_*`.
- **Browser extension:** the user-configured `appUrl` in
  `browser.storage.local`, falling back to `DEFAULT_APP_URL`, which the build
  bakes in from `FRONTEND_URL` (`packages/browser-extension/utils/config.js`,
  injected with webpack's `DefinePlugin`). The build throws when `FRONTEND_URL`
  is unset. Keep it that way: a silent fallback once shipped a production build
  that pointed at `localhost`.
- **Command-line client:** `FOMOPLAYER_API_URL` from the environment
  (`packages/cli/src/config.js`).
- **PR previews:** the variables that make per-PR preview domains work are in
  [`PREVIEW_DEPLOYMENT.md`](../PREVIEW_DEPLOYMENT.md).

## Exceptions

- **Tests** may use `fomoplayer.com`, or any stable hostname, as a fixture
  string: they are not deployed.
- **Identifiers that look like domains but are not deployment URLs** stay as
  they are, because they must not change between environments. Examples: the
  Firefox gecko extension ID `fomoplayer-extension@fomoplayer.com`, email-style
  identifiers, and OIDC (OpenID Connect) issuer URLs that name a fixed
  authority.
