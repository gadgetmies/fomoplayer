import React from 'react'
import browser from '../browser'

import type { StorePanelProps } from './types'

export default class MultiStorePlayerPanel extends React.Component<StorePanelProps> {
  constructor(props: StorePanelProps) {
    super(props)
  }

  render() {
    return (
      <div>
        <h2>Player</h2>
        <p key={'player-logout'}>
          <button
            id="player-logout"
            disabled={this.props.running}
            onClick={() => browser.runtime.sendMessage({ type: 'logging-out' })}
          >
            Logout
          </button>
        </p>
        <p key={'player-open'}>
          {!this.props.isCurrent ? (
            <button id="player-open" onClick={() => browser.tabs.create({ active: true, url: this.props.appUrl })}>
              Open Player
            </button>
          ) : null}
        </p>
      </div>
    )
  }
}
