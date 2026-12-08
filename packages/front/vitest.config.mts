// The test settings live apart from vite.config.mts: the Docker image installs with NODE_ENV=production,
// which leaves out vitest, and `vite build` must still be able to load its config.
import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config.mts'

export default defineConfig((env) =>
  mergeConfig(viteConfig(env), {
    test: {
      environment: 'jsdom',
      globals: true,
      include: ['src/**/*.test.{ts,tsx}'],
      server: { deps: { inline: [/waveform-generator-web/] } },
    },
  }),
)
