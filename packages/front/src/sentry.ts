// Front-end Sentry initialisation. Loaded as the FIRST import of src/index.tsx
// so any errors during React bootstrap are captured. ES imports are hoisted,
// so init must happen at module-evaluation time (here), not when a caller
// invokes a function.

import * as Sentry from '@sentry/browser'

const RUNTIME_TAG = 'front'

const resolveRelease = () => {
  if (import.meta.env.REACT_APP_SENTRY_RELEASE) return import.meta.env.REACT_APP_SENTRY_RELEASE
  if (import.meta.env.REACT_APP_GIT_SHA) return `front@${import.meta.env.REACT_APP_GIT_SHA.slice(0, 7)}`
  return undefined
}

const dsn = import.meta.env.REACT_APP_SENTRY_DSN
let initState: { enabled: true } | { enabled: false; reason: string }

if (dsn) {
  Sentry.init({
    dsn,
    environment: import.meta.env.REACT_APP_SENTRY_ENVIRONMENT || import.meta.env.REACT_APP_ENV || 'development',
    release: resolveRelease(),
    tracesSampleRate: 0,
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,
    integrations: [],
  })
  Sentry.setTag('runtime', RUNTIME_TAG)
  initState = { enabled: true }
} else {
  initState = { enabled: false, reason: 'no_dsn' }
}

export const sentryInitState = initState
export { Sentry, RUNTIME_TAG }
