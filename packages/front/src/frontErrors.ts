// Decisions behind the front-end's error handling (see docs/front-end-errors.md): whether a failed part of the page is
// restored again, which window errors are browser noise rather than app failures, and how a repeated error message
// folds into the notice already shown.

// A part that fails again this soon after it was restored is not restored again: it would only fail again.
export const RESTORE_WINDOW_MS = 10000

export const shouldRestore = ({
  lastRestoredAt,
  now,
}: {
  lastRestoredAt: number | null | undefined
  now: number
}): boolean => lastRestoredAt === null || lastRestoredAt === undefined || now - lastRestoredAt > RESTORE_WINDOW_MS

const NOISE_MESSAGES = [/^ResizeObserver loop/, /^Script error\.?$/]

// `error` is the thrown value or the rejection reason; `message` the window error event's message.
interface ErrorLike {
  name?: string
  message?: string
  stack?: string
}

export const isNoise = ({ error, message }: { error?: ErrorLike | null; message?: string }): boolean => {
  if (error && (error.name === 'AbortError' || error.name === 'CanceledError')) return true
  const text = message || (error && error.message) || ''
  return NOISE_MESSAGES.some((pattern) => pattern.test(text)) && !(error && error.stack)
}

// The text shown for an error nothing else handled.
export const describeError = (error: unknown): string => {
  const detail = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  return detail ? `Something went wrong: ${detail}` : 'Something went wrong'
}

export interface ErrorNotice {
  id: number
  message: string
  count: number
  offerReload: boolean
}

// The notice to show after `incoming` is raised while `current` is shown: the same message adds to its count (and
// keeps an offered reload), any other message replaces it.
export const mergeNotice = (
  current: ErrorNotice | null | undefined,
  incoming: { message: string; offerReload?: boolean },
  id: number,
): ErrorNotice =>
  current && current.message === incoming.message
    ? { ...current, id, count: current.count + 1, offerReload: current.offerReload || Boolean(incoming.offerReload) }
    : { id, message: incoming.message, count: 1, offerReload: Boolean(incoming.offerReload) }
