import resolveServiceURL = require('./resolveServiceURL')
import ci = require('./config.ci')
import development = require('./config.development')
import production = require('./config.production')
import test = require('./config.test')

interface EnvConfig {
  IP: string | undefined
  API_PORT: string | number | undefined
  API_URL: string | undefined
  FRONTEND_PORT: string | number | undefined
  FRONTEND_URL: string | undefined
}

// Every environment file is imported statically so that the web app's bundle (Vite) can include them.
const configs: Record<string, EnvConfig> = { ci, development, production, test }

const createSharedConfig = (nodeEnv?: string) => {
  const config = configs[nodeEnv || 'development']
  if (!config) {
    throw new Error(`Cannot find config for NODE_ENV '${nodeEnv}'`)
  }

  return {
    resolveServiceURL,
    config: {
      ...config,
      RAW_FRONTEND_URL: config.FRONTEND_URL,
      RAW_API_URL: config.API_URL,
      FRONTEND_PORT: config.FRONTEND_PORT,
      FRONTEND_URL: resolveServiceURL(config.FRONTEND_URL, config.IP, config.FRONTEND_PORT),
      API_URL: resolveServiceURL(config.API_URL, config.IP, config.API_PORT, '/api'),
    },
  }
}

// `export =` keeps `require('fomoplayer_shared/config')(nodeEnv)` working for the CommonJS callers
// (back end, browser extension webpack config); the namespace carries the exported type.
declare namespace createSharedConfig {
  export type { EnvConfig }
}

export = createSharedConfig
