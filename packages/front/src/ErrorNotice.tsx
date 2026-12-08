import './UndoNotice.css'
import './ErrorNotice.css'
import React, { useEffect, useRef } from 'react'
import type { ErrorNotice as ErrorNoticeState } from './frontErrors'

export const ERROR_NOTICE_SECONDS = 15

// The band below the top bar that reports an error the page recovered from. It goes away by itself after a while or
// when closed; it offers Reload page only when the page could not recover by itself.
interface ErrorNoticeProps {
  notice: ErrorNoticeState | null | undefined
  onDismiss: (id: number) => void
}

const ErrorNotice = ({ notice, onDismiss }: ErrorNoticeProps) => {
  const dismiss = useRef(onDismiss)
  dismiss.current = onDismiss
  useEffect(() => {
    if (!notice) return undefined
    const timer = setTimeout(() => dismiss.current(notice.id), ERROR_NOTICE_SECONDS * 1000)
    return () => clearTimeout(timer)
  }, [notice])

  if (!notice) return null
  return (
    <div className="undo-notice error-notice" role="alert" data-testid="error-notice">
      <span className="undo-notice-message" data-testid="error-notice-message">
        {notice.message}
        {notice.count > 1 && <small data-testid="error-notice-count"> ({notice.count})</small>}
      </span>
      {notice.offerReload && (
        <button
          type="button"
          className="button button-push_button button-push_button-small button-push_button-primary"
          data-testid="error-notice-reload"
          onClick={() => window.location.reload()}
        >
          Reload page
        </button>
      )}
      <button type="button" className="undo-notice-close" aria-label="Close" onClick={() => onDismiss(notice.id)}>
        ×
      </button>
    </div>
  )
}

export default ErrorNotice
