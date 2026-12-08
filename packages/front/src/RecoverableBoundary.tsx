import './RecoverableBoundary.css'
import React from 'react'
import ErrorNoticeContext, { type ShowErrorNotice } from './ErrorNoticeContext'
import { CrashTest, reportRenderError } from './ErrorFallback'
import { shouldRestore } from './frontErrors'

// One restorable part of the page (the top bar, the track list, the player, a page, a popup). When it fails to
// render, the error is reported, the error notice says so and the part is rendered again from the app's current
// state; only the part's own component state is lost, the rest of the page keeps going. A part that fails again soon
// after it was restored is replaced by a message with Try again, and the notice offers Reload page.
// `part` names it in tests (?crashTest=<part>), `label` in the notice ("The track list").
interface RecoverableBoundaryProps {
  part: string
  label: string
  placeholderClassName?: string
  children?: React.ReactNode
}

interface RecoverableBoundaryState {
  failed: boolean
  gaveUp: boolean
  generation: number
}

class RecoverableBoundary extends React.Component<RecoverableBoundaryProps, RecoverableBoundaryState> {
  static contextType = ErrorNoticeContext

  state = { failed: false, gaveUp: false, generation: 0 }

  lastRestoredAt: number | null = null

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    reportRenderError(error, info)
    const now = Date.now()
    const showErrorNotice = this.context as ShowErrorNotice
    if (shouldRestore({ lastRestoredAt: this.lastRestoredAt, now })) {
      this.lastRestoredAt = now
      showErrorNotice({ message: `${this.props.label} hit an error and was restored.` })
      this.setState(({ generation }) => ({ failed: false, generation: generation + 1 }))
    } else {
      showErrorNotice({ message: `${this.props.label} could not be shown.`, offerReload: true })
      this.setState({ gaveUp: true })
    }
  }

  tryAgain() {
    this.lastRestoredAt = Date.now()
    this.setState(({ generation }) => ({ failed: false, gaveUp: false, generation: generation + 1 }))
  }

  render() {
    const { part, label, placeholderClassName = '', children } = this.props
    if (this.state.gaveUp) {
      return (
        <div
          className={`recoverable-placeholder ${placeholderClassName}`}
          data-testid={`recoverable-placeholder-${part}`}
        >
          <span>{label} could not be shown.</span>
          <button
            type="button"
            className="button button-push_button button-push_button-small button-push_button-primary"
            data-testid={`recoverable-try-again-${part}`}
            onClick={() => this.tryAgain()}
          >
            Try again
          </button>
        </div>
      )
    }
    if (this.state.failed) return null
    return (
      <React.Fragment key={this.state.generation}>
        <CrashTest part={part} restores={this.state.generation} />
        {children}
      </React.Fragment>
    )
  }
}

export default RecoverableBoundary
