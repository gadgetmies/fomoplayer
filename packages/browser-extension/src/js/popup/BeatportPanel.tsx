import React from 'react'
import browser from '../browser'
import CartPushSection from './cart-push/CartPushSection'
import type { StorePanelProps } from './types'

const getActiveTabId = async () => {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
  return tab?.id
}

// What the content script answers is not modelled here; callers read only the fields they need.
const sendToActiveContent = async (message: { type: string; [key: string]: unknown }): Promise<any> => {
  const tabId = await getActiveTabId()
  if (typeof tabId !== 'number') return null
  try {
    return await browser.tabs.sendMessage(tabId, message)
  } catch (e) {
    // Content script may not yet be loaded on a non-Beatport tab.
    return null
  }
}

const LOGIN_CACHE_KEY = 'beatportLoginCache'
const LOGIN_CACHE_TTL_MS = 60_000

const readCachedLoggedIn = async () => {
  try {
    const stored = await browser.storage.local.get(LOGIN_CACHE_KEY)
    const entry = stored?.[LOGIN_CACHE_KEY] as { ts?: unknown; loggedIn?: unknown } | undefined
    if (!entry || typeof entry.ts !== 'number') return null
    if (Date.now() - entry.ts > LOGIN_CACHE_TTL_MS) return null
    return Boolean(entry.loggedIn)
  } catch {
    return null
  }
}

interface BeatportPanelState {
  loggedIn: boolean
  hasPlayables: boolean
}

export default class BeatportPanel extends React.Component<StorePanelProps, BeatportPanelState> {
  constructor(props: StorePanelProps) {
    super(props)
    this.state = { loggedIn: false, hasPlayables: false }
  }

  async componentDidMount() {
    const cached = await readCachedLoggedIn()
    if (cached !== null) this.setState({ loggedIn: cached })
    const probe = await sendToActiveContent({ type: 'beatport:probe' })
    if (probe) this.setState({ loggedIn: !!probe.loggedIn, hasPlayables: !!probe.hasPlayables })
  }

  async withRunning(action: () => Promise<unknown>) {
    this.props.setRunning(true)
    try {
      await action()
    } catch (e) {
      browser.runtime.sendMessage({
        type: 'error',
        message: 'Beatport panel action failed',
        stack: (e as Error | undefined)?.stack || String(e),
      })
    }
  }

  render() {
    const { running, isCurrent, cartPushBusy } = this.props
    const { loggedIn, hasPlayables } = this.state

    return (
      <div>
        <h2>Beatport</h2>
        {!isCurrent ? (
          <button
            id="beatport-open"
            onClick={() => browser.tabs.create({ active: true, url: 'https://www.beatport.com' })}
          >
            Open Beatport
          </button>
        ) : (
          <>
            <p key="beatport-current">
              <button
                id="beatport-current"
                disabled={running || !hasPlayables}
                onClick={() => this.withRunning(() => sendToActiveContent({ type: 'beatport:scrape-current-page' }))}
              >
                Send tracks from current page
              </button>
            </p>
            <h3>Sync (requires login)</h3>
            <p key="beatport-new-tracks">
              <button
                id="beatport-new-tracks"
                disabled={running || !loggedIn}
                onClick={() =>
                  this.withRunning(() =>
                    sendToActiveContent({
                      type: 'beatport:scrape-my-beatport',
                      pageCount: 20,
                      trackType: 'tracks',
                    }),
                  )
                }
              >
                My Beatport tracks
              </button>
            </p>
            <p key="beatport-new-artists-and-labels">
              <button
                id="beatport-new-artists-and-labels"
                disabled={running || !loggedIn}
                onClick={() =>
                  this.withRunning(() => sendToActiveContent({ type: 'beatport:scrape-artists-and-labels' }))
                }
              >
                My Beatport artists and labels
              </button>
            </p>
            <p key="beatport-downloaded">
              <button
                id="beatport-downloaded"
                disabled={running || !loggedIn}
                onClick={() => this.withRunning(() => sendToActiveContent({ type: 'beatport:scrape-my-library' }))}
              >
                My Library
              </button>
            </p>
          </>
        )}
        <CartPushSection store="beatport" isCurrent={isCurrent} busy={running || cartPushBusy} />
      </div>
    )
  }
}
