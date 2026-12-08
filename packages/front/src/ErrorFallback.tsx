import React from 'react'
import { Sentry } from './sentry'
import { requestWithCredentials } from './request-json-with-credentials'
import './buttons.css'
import './ErrorFallback.css'

const serializeError = (error: unknown) =>
  error instanceof Error ? { name: error.name, message: error.message, stack: error.stack } : { message: String(error) }

// React does not forward errors caught by an error boundary to the global error handlers in
// production builds, so report them explicitly: to Sentry (works without a session) and to the
// backend log (needs a session; failures are ignored so reporting never throws).
export const reportRenderError = (error: unknown, { componentStack }: { componentStack?: string | null } = {}) => {
  Sentry.captureException(error, { contexts: { react: { componentStack } } })
  requestWithCredentials({
    path: '/log/error',
    method: 'POST',
    body: { error: serializeError(error), componentStack },
  }).catch(() => {})
}

// The last resort, for an error outside every restorable part of the page (see RecoverableBoundary).
export const ErrorFallback = () => (
  <div className="error-fallback" role="alert">
    <h2>Something went wrong</h2>
    <p>The error has been reported. The page could not keep its state; reloading it starts it again.</p>
    <button
      className="button button-push_button button-push_button-large button-push_button-primary"
      onClick={() => window.location.reload()}
    >
      Reload
    </button>
  </div>
)

// Test hook, like ?sentryTest=1 in index.js. Without `part`: visit any page with ?crashTest=1 to throw during render
// outside every restorable part. With `part` (inside a RecoverableBoundary, which passes how many times it has
// restored the part): ?crashTest=<part> makes the part fail until it has been restored once, and
// ?crashTest=<part>:<n> until it has been restored n times. Counting restores rather than renders keeps it stable
// when React retries a failed render before the boundary catches it.
export const CrashTest = ({ part, restores = 0 }: { part?: string; restores?: number }) => {
  const value = new URLSearchParams(window.location.search).get('crashTest')
  if (!value) return null
  if (!part) {
    if (value === '1') throw new Error('crash-test (front): synthetic render error for error boundary verification')
    return null
  }
  const [name, times = '1'] = value.split(':')
  if (name === part && restores < Number(times)) {
    throw new Error(`crash-test (front): synthetic render error in ${part}`)
  }
  return null
}
