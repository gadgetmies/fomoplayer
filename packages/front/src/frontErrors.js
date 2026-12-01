// Decisions behind the front-end's error handling (see docs/front-end-errors.md): whether a failed part of the page is
// restored again, which window errors are browser noise rather than app failures, and how a repeated error message
// folds into the notice already shown.

// A part that fails again this soon after it was restored is not restored again: it would only fail again.
export const RESTORE_WINDOW_MS = 10000

export const shouldRestore = ({ lastRestoredAt, now }) =>
  lastRestoredAt === null || lastRestoredAt === undefined || now - lastRestoredAt > RESTORE_WINDOW_MS

const NOISE_MESSAGES = [/^ResizeObserver loop/, /^Script error\.?$/]

// `error` is the thrown value or the rejection reason; `message` the window error event's message.
export const isNoise = ({ error, message }) => {
  if (error && (error.name === 'AbortError' || error.name === 'CanceledError')) return true
  const text = message || (error && error.message) || ''
  return NOISE_MESSAGES.some((pattern) => pattern.test(text)) && !(error && error.stack)
}

// The text shown for an error nothing else handled.
export const describeError = (error) => {
  const detail = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  return detail ? `Something went wrong: ${detail}` : 'Something went wrong'
}

// The notice to show after `incoming` is raised while `current` is shown: the same message adds to its count (and
// keeps an offered reload), any other message replaces it.
export const mergeNotice = (current, incoming, id) =>
  current && current.message === incoming.message
    ? { ...current, id, count: current.count + 1, offerReload: current.offerReload || Boolean(incoming.offerReload) }
    : { id, message: incoming.message, count: 1, offerReload: Boolean(incoming.offerReload) }
