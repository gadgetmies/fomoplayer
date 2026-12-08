export const HEARD_MESSAGE_TYPE = 'bandcamp:report-heard'

export const buildHeardReportMessage = (track: unknown) => ({ type: HEARD_MESSAGE_TYPE, track })

export const attachHeardReporting = (
  audioEl: Pick<HTMLAudioElement, 'addEventListener' | 'removeEventListener'> | null | undefined,
  getCurrentTrack: () => unknown,
  sendMessage: (message: { type: string; track: unknown }) => unknown,
): (() => void) => {
  if (!audioEl || typeof audioEl.addEventListener !== 'function') return () => {}
  const handler = () => {
    const track = getCurrentTrack()
    if (!track) return
    try {
      const result = sendMessage(buildHeardReportMessage(track))
      if (result && typeof (result as Promise<unknown>).catch === 'function') (result as Promise<unknown>).catch(() => {})
    } catch (_) {
      // sendMessage threw synchronously — ignore; transient and self-recovers
    }
  }
  audioEl.addEventListener('play', handler)
  return () => audioEl.removeEventListener('play', handler)
}
