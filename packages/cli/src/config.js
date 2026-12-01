'use strict'

// conf is ESM-only; loaded via require(esm), which exposes the class as `default`.
const Conf = require('conf').default

// FOMOPLAYER_CONFIG_DIR moves the stored keys elsewhere (tests use a temporary directory).
const conf = new Conf({
  projectName: 'fomoplayer',
  ...(process.env.FOMOPLAYER_CONFIG_DIR ? { cwd: process.env.FOMOPLAYER_CONFIG_DIR } : {}),
})

// Reads FOMOPLAYER_API_URL env. Per repo AGENTS.md the deployment URL is not
// baked into the source — the user is expected to set the env var (e.g. in a
// shell profile or via `FOMOPLAYER_API_URL=… fomoplayer …`). The value is the
// API base URL including the `/api` prefix (matching the analyser convention),
// e.g. `https://fomoplayer.com/api`. A trailing slash is tolerated and stripped
// so callers can use either form.
const getApiUrl = () => {
  const url = process.env.FOMOPLAYER_API_URL
  if (!url) {
    throw new Error(
      'FOMOPLAYER_API_URL must be set (e.g. https://fomoplayer.com/api). ' +
        'Export it in your shell profile or pass it inline before invoking the CLI.',
    )
  }
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    parsed = null
  }
  if (!parsed || !['http:', 'https:'].includes(parsed.protocol)) {
    // An unset variable in .mcp.json reaches us as the literal text `${NAME}`.
    throw new Error(`FOMOPLAYER_API_URL is not an http(s) URL: "${url}". Set the variable it is read from.`)
  }
  return url.replace(/\/+$/, '')
}

// Keys are stored per API URL, so one machine can be logged in to a local
// backend and to production at the same time. FOMOPLAYER_API_KEY overrides the
// stored key. `apiKey` is where keys were stored before they were per URL.
const getApiKey = (apiUrl = getApiUrl()) =>
  process.env.FOMOPLAYER_API_KEY || conf.get('apiKeys')?.[apiUrl] || conf.get('apiKey') || null

const setApiKey = (key, apiUrl = getApiUrl()) => conf.set('apiKeys', { ...conf.get('apiKeys'), [apiUrl]: key })

const clearApiKey = (apiUrl = getApiUrl()) => {
  const { [apiUrl]: _removed, ...rest } = conf.get('apiKeys') ?? {}
  conf.set('apiKeys', rest)
}

module.exports = { getApiKey, setApiKey, clearApiKey, getApiUrl }
