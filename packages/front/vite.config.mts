import { defineConfig } from 'vitest/config'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// The deployment sets API_URL, FRONTEND_URL, NODE_ENV, PREVIEW_ENV and SENTRY_RELEASE; the `start` and `build`
// scripts in package.json pass them on as REACT_APP_* variables. Those are exposed to the code as
// `import.meta.env.REACT_APP_*` (typed in src/vite-env.d.ts).
const envPrefix = 'REACT_APP_'

// The files in packages/shared use TypeScript's CommonJS forms (`export = value`, `import x = require('y')`) so that
// the back end and the browser extension's webpack config can still `require` them. Vite's TypeScript transform only
// handles ES modules, so give it the ES form of the same two statements before it compiles those files.
const sharedForTheBundle = (): Plugin => ({
  name: 'fomoplayer-shared-for-the-bundle',
  enforce: 'pre',
  transform(code, id) {
    if (!/\/packages\/shared\/[^/]+\.ts$/.test(id)) return null
    // Every statement keeps its line, so the source maps stay right.
    const transformed = code
      .replace(/^import type \w+ = require\([^)]*\)$/gm, '')
      .replace(/^import (\w+) = require\(([^)]*)\)/gm, 'import $1 from $2')
      .replace(/^export = /gm, 'export default ')
      // The same files read `process.env` under Node, which does not exist in the browser. In the app they read the
      // `import.meta.env` the rest of the app gets: the REACT_APP_* values, and nothing else from the build machine.
      .replace(/\bprocess\.env\b/g, 'import.meta.env')
    return { code: transformed, map: null }
  },
})

export default defineConfig(() => {
  return {
    plugins: [sharedForTheBundle(), react()],
    envPrefix,
    server: {
      host: true,
      port: 4004,
      strictPort: true,
      proxy: {
        // The back end serves its routes under /api, so the path is forwarded unchanged.
        '/api': {
          target: 'http://localhost:4003', // TODO: fix: config.API_URL,
          changeOrigin: true,
        },
      },
    },
    build: {
      outDir: 'build',
      // Keep the CRA layout: hashed files under static/ (packages/back/public/static/ is ignored by git).
      assetsDir: 'static',
      sourcemap: true,
      // The former browserslist (">0.2%, not dead, not ie <= 11, not op_mini all") has no Vite equivalent;
      // Vite's default baseline targets are close.
      target: 'baseline-widely-available',
    },
    test: {
      environment: 'jsdom',
      globals: true,
      include: ['src/**/*.test.{ts,tsx}'],
      server: { deps: { inline: [/waveform-generator-web/] } },
    },
  }
})
