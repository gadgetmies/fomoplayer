import * as R from 'ramda'
import React from 'react'

import browser from '../browser'
import Login from './Login'
import BeatportPanel from './BeatportPanel'
import BandcampPanel from './BandcampPanel'
import MultiStorePlayerPanel from './MultiStorePlayerPanel'
import Error from './Error'
import Status from './Status'
import { RunStatus } from '../cart-push/state'
import type { CartPushRun } from '../cart-push/state'
import type { ErrorMessage, StorePanelProps } from './types'

type PanelComponent = React.ComponentType<StorePanelProps>

interface Panel {
  storeName: string
  matcher: RegExp
  component: PanelComponent
}

interface RootState {
  running?: boolean
  loggedIn: boolean
  currentHostname: string
  enabledStores?: Record<string, boolean>
  panels: Panel[]
  error: ErrorMessage | null | undefined
  appUrl?: string
  operationStatus?: string
  operationProgress?: number
  cartPushRun?: CartPushRun
}

interface StoredPopupState {
  running?: boolean
  refreshToken?: unknown
  enabledStores?: Record<string, boolean>
  appUrl?: string
  error?: ErrorMessage
  operationStatus?: string
  operationProgress?: number
  cartPushRun?: CartPushRun
}

const getCurrentHostname = (tabArray: { url?: string }[]) => (tabArray[0] && tabArray[0].url) || ''

export default class Root extends React.Component<{}, RootState> {
  constructor(props: {}) {
    super(props)
    this.state = {
      running: true,
      loggedIn: false,
      currentHostname: '',
      enabledStores: {},
      panels: [],
      error: null,
    }

    browser.runtime.onMessage.addListener((rawMessage: unknown) => {
      const message = rawMessage as { type: string; success?: boolean }
      if (message.type === 'login') {
        this.setState({ loggedIn: message.success as boolean })
      } else if (message.type === 'logout') {
        this.setState({ loggedIn: false })
      } else if (message.type === 'done') {
        this.setRunning(false)
      } else if (message.type === 'error') {
        this.setState({ error: message as ErrorMessage })
      }
      this.refresh()
    })

    this.refresh = this.refresh.bind(this)
    this.setRunning = this.setRunning.bind(this)
    this.handleReset = this.handleReset.bind(this)
    this.handleStorageChanged = this.handleStorageChanged.bind(this)
    this.refresh()
  }

  componentDidMount() {
    if (browser.storage.onChanged && browser.storage.onChanged.addListener) {
      browser.storage.onChanged.addListener(this.handleStorageChanged)
    }
  }

  componentWillUnmount() {
    if (browser.storage.onChanged && browser.storage.onChanged.removeListener) {
      browser.storage.onChanged.removeListener(this.handleStorageChanged)
    }
  }

  handleStorageChanged(changes: Record<string, unknown>, areaName: string) {
    if (areaName !== 'local') return
    // Watch keys that affect what the top-level Status panel and panels render.
    const watched = ['running', 'operationStatus', 'operationProgress', 'cartPushRun', 'error']
    if (watched.some((k) => k in changes)) this.refresh()
  }

  async refresh() {
    const tabs = await browser.tabs.query({ active: true, currentWindow: true })
    const stored = (await browser.storage.local.get([
      'running',
      'refreshToken',
      'enabledStores',
      'appUrl',
      'error',
      'operationStatus',
      'operationProgress',
      'cartPushRun',
    ])) as StoredPopupState
    const currentHostname = getCurrentHostname(tabs)
    const resolvedAppUrl = stored.appUrl || DEFAULT_APP_URL

    const panels = [
      { storeName: 'fomoplayer', matcher: new RegExp(`^${resolvedAppUrl}`), component: MultiStorePlayerPanel },
      { storeName: 'beatport', matcher: /^https:\/\/.*\.beatport\.com/, component: BeatportPanel },
      { storeName: 'bandcamp', matcher: /^https:\/\/.*\.?bandcamp\.com/, component: BandcampPanel },
    ]

    this.setState({
      loggedIn: stored.refreshToken !== undefined,
      currentHostname,
      running: stored.running,
      enabledStores: stored.enabledStores,
      panels,
      appUrl: resolvedAppUrl,
      error: stored.error,
      operationStatus: stored.operationStatus,
      operationProgress: stored.operationProgress,
      cartPushRun: stored.cartPushRun,
    })
  }

  async setRunning(state: boolean) {
    await browser.storage.local.set({ running: state })
    this.setState({ running: state })
  }

  async handleReset() {
    try {
      await browser.runtime.sendMessage({ type: 'logging-out' })
    } catch (e) {
      console.warn('Logout broadcast failed during reset', e)
    }
    await browser.storage.local.clear()
    this.setState({ running: false, loggedIn: false })
  }

  render() {
    // A cart push runs entirely in the service worker; its state lives in
    // `cartPushRun`. It drives the global Status panel and disables the
    // cart-push section, but it is deliberately NOT folded into `running`:
    // that prop gates the unrelated sync / "Send tracks" buttons, which a
    // cart push has no reason to block.
    const cartPushStatus = this.state.cartPushRun && this.state.cartPushRun.status
    const cartPushBusy = cartPushStatus === RunStatus.RUNNING || cartPushStatus === RunStatus.AWAITING_NEXT_BATCH
    const showStatusPanel = !!(this.state.running || cartPushBusy)

    const panelProps: Omit<StorePanelProps, 'isCurrent'> = {
      setRunning: this.setRunning,
      running: this.state.running,
      cartPushBusy,
      appUrl: this.state.appUrl as string,
      operationStatus: this.state.operationStatus,
      operationProgress: this.state.operationProgress,
    }

    const enabledPanels = this.state.panels.filter((panel) => {
      const enabled = R.path(['enabledStores', panel.storeName], this.state)
      return enabled !== undefined ? enabled : true
    })

    const current = enabledPanels.find((panel) => this.state.currentHostname.match(panel.matcher))
    const rest = R.without([current], enabledPanels)
    const components = current ? [current, ...rest] : rest

    return (
      <>
        <button onClick={this.handleReset}>Reset</button>
        {this.state.error ? (
          <Error error={this.state.error} />
        ) : !this.state.loggedIn ? (
          <Login />
        ) : (
          <>
            {showStatusPanel ? (
              <Status message={this.state.operationStatus} progress={this.state.operationProgress} />
            ) : null}
            {components.map((component) =>
              React.createElement(component.component, {
                key: component.storeName,
                isCurrent: component === current,
                ...panelProps,
              }),
            )}
          </>
        )}
      </>
    )
  }
}
