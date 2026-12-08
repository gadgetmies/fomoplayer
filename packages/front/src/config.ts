import createSharedConfig from 'fomoplayer_shared/config'
import resolveApiURL from './resolveApiURL'

const shared = createSharedConfig(import.meta.env.REACT_APP_ENV)
const {
  config: { API_URL, RAW_API_URL, FRONTEND_URL, FRONTEND_PORT },
} = shared

const isBrowserRuntime = typeof window !== 'undefined'
const isPreviewEnv = String(import.meta.env.REACT_APP_PREVIEW_ENV || '').toLowerCase() === 'true'

const config = {
  serviceURL: FRONTEND_URL as string,
  servicePort: FRONTEND_PORT as string | number,
  isPreviewEnv,
  apiURL: resolveApiURL({
    apiURL: API_URL as string,
    rawApiURL: RAW_API_URL,
    hostname: isBrowserRuntime ? window.location.hostname : undefined,
    isBrowserRuntime,
  }),
}

export const { serviceURL, servicePort, apiURL } = config
export { isPreviewEnv }
export default config
