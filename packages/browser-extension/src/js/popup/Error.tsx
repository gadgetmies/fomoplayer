import React from 'react'
import newGithubIssueUrl from 'new-github-issue-url'
import browser from '../browser'

import type { ErrorMessage } from './types'

interface ErrorProps {
  error: ErrorMessage
}

export default class Error extends React.Component<ErrorProps> {
  constructor(props: ErrorProps) {
    super(props)

    this.createIssue = this.createIssue.bind(this)
    this.clearError = this.clearError.bind(this)
  }

  createIssue() {
    const issueUrl = newGithubIssueUrl({
      user: 'gadgetmies',
      repo: 'fomoplayer',
      body: `Please tell us, what you were trying to do:

---
Details: ${this.props.error.stack}`,
    })

    browser.tabs.create({ url: issueUrl, active: true })
  }

  clearError() {
    browser.runtime.sendMessage({ type: 'clearError' })
  }

  render() {
    return (
      <>
        <h1>Error</h1>
        <p>{this.props.error.message}</p>
        <p>
          <button onClick={this.createIssue}>Create an issue on Github</button>
        </p>
        <p>
          <button onClick={this.clearError}>OK</button>
        </p>
      </>
    )
  }
}
