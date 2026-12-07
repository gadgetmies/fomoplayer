// Sticky bottom player UI rendered into a shadow DOM on every bandcamp page.
// State is fed by the audio host via the `audio:state` runtime broadcast;
// transport actions are sent back through the worker, which forwards to the
// offscreen / background audio host.
import browser from '../../browser'
import { SPINNER_CSS, spinnerHTML } from './spinner'
import { getPendingAdds, subscribePendingAdds } from './pending-adds'
import { colors } from 'fomoplayer_shared/theme'
import type { AudioState, AudioTrack } from '../../audio-types'

const HOST_ID = 'fomoplayer-bandcamp-player-host'

// The worker's answers are not modelled; only the fields read below are named.
interface WorkerResponse {
  state?: Partial<PlayerState>
  data?: { state?: Partial<PlayerState> }
  [key: string]: unknown
}

const sendToWorker = (message: { type: string; [key: string]: unknown }): Promise<WorkerResponse | null | undefined> =>
  browser.runtime.sendMessage(message).catch(() => null) as Promise<WorkerResponse | null | undefined>

const formatTime = (seconds: number) => {
  if (!seconds || !Number.isFinite(seconds)) return '0:00'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}

const STYLE = `
  :host { all: initial; position: fixed; bottom: 0; left: 0; right: 0; z-index: 2147483646; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; }
  .player {
    background: #1a1a1a; color: #f1f1f1;
    border-top: 1px solid #2c2c2c;
    box-shadow: 0 -4px 18px rgba(0,0,0,0.45);
    padding: 8px 12px 10px;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    align-items: center;
    gap: 12px;
  }
  .player.hidden { display: none; }
  .meta { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .art { width: 40px; height: 40px; background: #333; border-radius: 2px; flex: none; background-size: cover; background-position: center; }
  .meta-text { min-width: 0; }
  .title { font-weight: 600; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .artist { font-size: 12px; color: #b8b8b8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .release-link { color: inherit; text-decoration: none; }
  .release-link:hover { text-decoration: underline; }
  .controls { display: flex; gap: 4px; align-items: center; }
  button.t {
    background: transparent; border: 1px solid transparent; color: #f1f1f1; cursor: pointer;
    width: 32px; height: 32px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
    padding: 0;
  }
  button.t:hover:not(:disabled) { background: #2c2c2c; }
  button.t:disabled { opacity: 0.4; cursor: default; }
  button.play { width: 40px; height: 40px; background: ${colors.brandPrimary}; }
  button.play:hover:not(:disabled) { background: ${colors.brandPrimaryHover}; }
  button.play svg { fill: #fff; }
  svg { width: 16px; height: 16px; fill: currentColor; }
  .right { display: flex; align-items: center; justify-content: flex-end; gap: 10px; min-width: 0; }
  .progress { flex: 1; min-width: 100px; max-width: 320px; display: flex; align-items: center; gap: 6px; font-size: 11px; color: #b8b8b8; }
  .bar { flex: 1; height: 16px; cursor: pointer; position: relative; background: transparent; }
  .bar::before { content: ''; position: absolute; left: 0; right: 0; height: 4px; top: 50%; transform: translateY(-50%); background: #2c2c2c; border-radius: 2px; }
  .bar-fill { position: absolute; left: 0; height: 4px; top: 50%; transform: translateY(-50%); background: ${colors.brandPrimary}; border-radius: 2px; }
  .queue-toggle { background: transparent; border: 1px solid #2c2c2c; color: #ddd; padding: 4px 10px; font-size: 11px; border-radius: 14px; cursor: pointer; }
  .queue-toggle:hover { background: #2c2c2c; }
  .queue-panel { background: #1a1a1a; color: #f1f1f1; border-top: 1px solid #2c2c2c; }
  .queue-panel.hidden { display: none; }
  .qlist { max-height: 220px; overflow-y: auto; padding: 6px 0; }
  .qfooter { display: flex; justify-content: flex-end; padding: 6px 12px 8px; border-top: 1px solid #232323; }
  .qclear { background: transparent; border: 1px solid #3c2424; color: #d97a7a; padding: 4px 10px; font-size: 11px; border-radius: 14px; cursor: pointer; }
  .qclear:hover { background: #3c2424; color: #f1c0c0; }
  .qrow { display: grid; grid-template-columns: 24px 1fr auto; gap: 8px; align-items: center; padding: 4px 12px; font-size: 12px; cursor: pointer; }
  .qrow:hover { background: #232323; }
  .qrow.active { background: ${colors.brandPrimaryActiveTint}; }
  .qrow .qtitle { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .qrow .qartist { color: #888; font-size: 11px; }
  .qrow .qlinks { font-size: 11px; color: #888; display: flex; gap: 8px; flex-wrap: wrap; margin-top: 2px; }
  .qrow .qlinks a { color: #b8b8b8; text-decoration: none; }
  .qrow .qlinks a:hover { color: #f1f1f1; text-decoration: underline; }
  .qrow .remove { background: transparent; border: none; color: #888; cursor: pointer; }
  .qrow .remove:hover { color: #f1f1f1; }
  .empty { padding: 8px 12px; color: #888; font-size: 12px; text-align: center; }
  .qpending {
    display: flex; align-items: center; gap: 8px;
    padding: 6px 12px; font-size: 12px; color: #aaa;
  }
  ${SPINNER_CSS}
`

const ICON = {
  play: '<svg viewBox="0 0 16 16"><path d="M3 2 L13 8 L3 14 Z"/></svg>',
  pause: '<svg viewBox="0 0 16 16"><rect x="3" y="2" width="3" height="12"/><rect x="10" y="2" width="3" height="12"/></svg>',
  prev: '<svg viewBox="0 0 16 16"><rect x="2" y="2" width="2" height="12"/><path d="M14 2 L5 8 L14 14 Z"/></svg>',
  next: '<svg viewBox="0 0 16 16"><rect x="12" y="2" width="2" height="12"/><path d="M2 2 L11 8 L2 14 Z"/></svg>',
  close: '<svg viewBox="0 0 16 16"><path d="M3 3 L13 13 M13 3 L3 13" stroke="currentColor" stroke-width="2" fill="none"/></svg>',
}

const renderShell = (root: ShadowRoot) => {
  const html = `
    <style>${STYLE}</style>
    <div class="queue-panel hidden" data-queue-panel>
      <div class="qlist" data-q></div>
      <div class="qfooter">
        <button class="qclear" data-queue-clear title="Clear queue">Clear queue</button>
      </div>
    </div>
    <div class="player hidden" data-player>
      <div class="meta">
        <div class="art" data-art></div>
        <div class="meta-text">
          <div class="title" data-title></div>
          <div class="artist"><span data-artist></span> &middot; <a class="release-link" data-release-link target="_blank" rel="noopener noreferrer"><span data-release></span></a></div>
        </div>
      </div>
      <div class="controls">
        <button class="t" data-prev title="Previous">${ICON.prev}</button>
        <button class="t play" data-play title="Play / Pause">${ICON.play}</button>
        <button class="t" data-next title="Next">${ICON.next}</button>
      </div>
      <div class="right">
        <div class="progress">
          <span data-current>0:00</span>
          <div class="bar" data-bar><div class="bar-fill" data-bar-fill></div></div>
          <span data-duration>0:00</span>
        </div>
        <button class="queue-toggle" data-queue-toggle title="Show queue" aria-label="Show queue">Show queue</button>
      </div>
    </div>
  `
  root.innerHTML = html
}

type PlayerState = Pick<AudioState, 'queue' | 'index' | 'playing' | 'position' | 'duration'>

let state: PlayerState = {
  queue: [],
  index: -1,
  playing: false,
  position: 0,
  duration: 0,
}

// The elements of the shell, filled in by ensureHost() right after the shell is stamped.
interface Refs {
  player: HTMLElement
  queuePanel: HTMLElement
  queue: HTMLElement
  queueToggle: HTMLButtonElement
  queueClear: HTMLButtonElement
  art: HTMLElement
  title: HTMLElement
  artist: HTMLElement
  release: HTMLElement
  releaseLink: HTMLAnchorElement
  play: HTMLButtonElement
  prev: HTMLButtonElement
  next: HTMLButtonElement
  current: HTMLElement
  duration: HTMLElement
  bar: HTMLElement
  barFill: HTMLElement
}

let host: HTMLElement | undefined
let shadow: ShadowRoot | undefined
let refs = {} as Refs
// Cache of last-rendered values so renderState can skip writes for fields
// that haven't changed. The audio host pushes state once per playback
// second, so without this guard the entire queue list gets rebuilt and its
// listeners re-attached every tick.
interface LastRender {
  hasTrack: boolean | null
  trackKey: string
  playing: boolean | null
  index: number
  duration: number
  positionSecond: number
  queueSignature: string
}

let lastRender = {} as LastRender
const resetRenderCache = () => {
  lastRender = {
    hasTrack: null,
    trackKey: '',
    playing: null,
    index: -1,
    duration: -1,
    positionSecond: -1,
    queueSignature: '',
  }
}
resetRenderCache()

const ensureHost = () => {
  if (host) return
  const existing = document.getElementById(HOST_ID)
  if (existing) {
    host = existing
    shadow = host.shadowRoot as ShadowRoot
  } else {
    host = document.createElement('div')
    host.id = HOST_ID
    document.documentElement.appendChild(host)
    shadow = host.attachShadow({ mode: 'open' })
  }
  renderShell(shadow)
  // The DOM is freshly stamped — discard any stale diff cache so the first
  // renderState() actually paints initial values into it.
  resetRenderCache()
  const root = shadow
  const q = <T extends HTMLElement>(selector: string) => root.querySelector(selector) as T
  refs = {
    player: q('[data-player]'),
    queuePanel: q('[data-queue-panel]'),
    queue: q('[data-q]'),
    queueToggle: q('[data-queue-toggle]'),
    queueClear: q('[data-queue-clear]'),
    art: q('[data-art]'),
    title: q('[data-title]'),
    artist: q('[data-artist]'),
    release: q('[data-release]'),
    releaseLink: q('[data-release-link]'),
    play: q('[data-play]'),
    prev: q('[data-prev]'),
    next: q('[data-next]'),
    current: q('[data-current]'),
    duration: q('[data-duration]'),
    bar: q('[data-bar]'),
    barFill: q('[data-bar-fill]'),
  }
  bindEvents()
}

const syncQueueToggleLabel = () => {
  const visible = !refs.queuePanel.classList.contains('hidden')
  const label = visible ? 'Hide queue' : 'Show queue'
  refs.queueToggle.textContent = label
  refs.queueToggle.title = label
  refs.queueToggle.setAttribute('aria-label', label)
}

const bindEvents = () => {
  refs.play.addEventListener('click', () => sendToWorker({ type: 'audio:toggle' }))
  refs.prev.addEventListener('click', () => sendToWorker({ type: 'audio:prev' }))
  refs.next.addEventListener('click', () => sendToWorker({ type: 'audio:next' }))
  refs.queueClear.addEventListener('click', () => {
    if (window.confirm('Clear the queue? This cannot be undone.')) {
      sendToWorker({ type: 'audio:clear' })
    }
  })
  refs.queueToggle.addEventListener('click', () => {
    refs.queuePanel.classList.toggle('hidden')
    syncQueueToggleLabel()
  })
  refs.bar.addEventListener('click', (e: MouseEvent) => {
    if (!state.duration) return
    const rect = refs.bar.getBoundingClientRect()
    const ratio = (e.clientX - rect.left) / rect.width
    sendToWorker({ type: 'audio:seek', position: ratio * state.duration })
  })
}

const renderEmptyState = () => {
  refs.player.classList.remove('hidden')
  refs.queuePanel.classList.add('hidden')
  syncQueueToggleLabel()
  refs.title.textContent = 'Fomo Player'
  refs.artist.textContent = 'Click "Queue" next to a Bandcamp track or release'
  refs.release.textContent = ''
  refs.releaseLink.removeAttribute('href')
  refs.art.style.backgroundImage = ''
  refs.play.innerHTML = ICON.play
  refs.play.disabled = true
  refs.prev.disabled = true
  refs.next.disabled = true
  refs.current.textContent = '0:00'
  refs.duration.textContent = '0:00'
  refs.barFill.style.width = '0%'
}

const updateActiveRow = () => {
  refs.queue.querySelectorAll<HTMLElement>('.qrow').forEach((row) => {
    const idx = Number(row.dataset.i)
    row.classList.toggle('active', idx === state.index)
  })
}

const pendingLabel = (count: number) => (count > 1 ? `Adding ${count} tracks…` : 'Adding…')

const renderPendingRow = (count: number) =>
  count > 0 ? `<div class="qpending" data-pending>${spinnerHTML(colors.brandPrimary)}<span>${pendingLabel(count)}</span></div>` : ''

const buildLinkHtml = (url: string | null | undefined, label: string) =>
  url ? `<a href="${escapeHtml(url)}">${label}</a>` : ''

const buildQueueLinks = (q: AudioTrack) =>
  [
    buildLinkHtml(q.trackUrl, 'Track'),
    buildLinkHtml(q.releaseUrl, 'Release'),
    buildLinkHtml(q.artistUrl, 'Catalog'),
    buildLinkHtml(q.labelUrl, 'Catalog'),
  ]
    .filter(Boolean)
    .join('')

const rebuildQueue = () => {
  const rowsHtml = state.queue
    .map((q, i) => {
      const links = buildQueueLinks(q)
      return `
        <div class="qrow ${i === state.index ? 'active' : ''}" data-i="${i}">
          <div>${i + 1}.</div>
          <div>
            <div class="qtitle">${escapeHtml(q.title || '')}</div>
            <div class="qartist">${escapeHtml(q.artist || '')}</div>
            ${links ? `<div class="qlinks">${links}</div>` : ''}
          </div>
          <button class="remove" data-remove="${i}" title="Remove">${ICON.close}</button>
        </div>
      `
    })
    .join('')
  refs.queue.innerHTML = rowsHtml + renderPendingRow(getPendingAdds())
  refs.queue.querySelectorAll<HTMLElement>('.qrow').forEach((row) => {
    row.addEventListener('click', (e) => {
      const target = e.target as Element
      if (target.closest('[data-remove]')) return
      if (target.closest('a')) return
      const idx = Number(row.dataset.i)
      sendToWorker({ type: 'audio:play-at', index: idx })
    })
  })
  refs.queue.querySelectorAll<HTMLElement>('[data-remove]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      const idx = Number(btn.dataset.remove)
      sendToWorker({ type: 'audio:remove-at', index: idx })
    })
  })
}

// Refresh just the pending tail without rebuilding the whole list. Called
// from the pending-adds subscription on every change so the spinner row
// appears the instant a Queue button is clicked.
const refreshPendingRow = () => {
  if (!host || !refs.queue) return
  const existing = refs.queue.querySelector('[data-pending]')
  const count = getPendingAdds()
  if (count <= 0) {
    if (existing) existing.remove()
    return
  }
  if (existing) {
    const labelEl = existing.querySelector('span')
    if (labelEl) labelEl.textContent = pendingLabel(count)
    return
  }
  const node = document.createElement('div')
  node.innerHTML = renderPendingRow(count)
  const row = node.firstElementChild
  if (row) refs.queue.appendChild(row)
}

const renderState = () => {
  if (!host) return
  const track = state.queue[state.index]
  const hasTrack = Boolean(track)

  // Queue list mirrors state.queue regardless of whether a track is active —
  // when the queue clears, the list must repaint to empty even though the
  // track-level early return below skips track/transport rendering.
  const queueSignature = state.queue.map((q) => q.bandcampId || q.audioUrl || '').join('|')
  if (queueSignature !== lastRender.queueSignature) {
    rebuildQueue()
    lastRender.queueSignature = queueSignature
  }

  if (hasTrack !== lastRender.hasTrack) {
    if (!hasTrack) renderEmptyState()
    else {
      refs.player.classList.remove('hidden')
      refs.play.disabled = false
    }
    lastRender.hasTrack = hasTrack
  }
  if (!hasTrack) return

  // Track-level info — only repaint when the active track changes.
  const trackKey = `${track.bandcampId || track.audioUrl || ''}|${track.title || ''}|${track.artist || ''}`
  if (trackKey !== lastRender.trackKey) {
    refs.title.textContent = track.title || ''
    refs.artist.textContent = track.artist || ''
    refs.release.textContent = track.releaseTitle || ''
    refs.releaseLink.href = track.releaseUrl || '#'
    refs.art.style.backgroundImage = track.releaseArtUrl ? `url("${track.releaseArtUrl}")` : ''
    lastRender.trackKey = trackKey
  }

  if (state.playing !== lastRender.playing) {
    refs.play.innerHTML = state.playing ? ICON.pause : ICON.play
    refs.play.title = state.playing ? 'Pause' : 'Play'
    lastRender.playing = state.playing
  }

  if (state.index !== lastRender.index) {
    refs.prev.disabled = state.index <= 0
    refs.next.disabled = state.index >= state.queue.length - 1
    updateActiveRow()
    lastRender.index = state.index
  }

  if (state.duration !== lastRender.duration) {
    refs.duration.textContent = formatTime(state.duration)
    lastRender.duration = state.duration
  }

  // Position — broadcasts already throttle to once per second, but track
  // the second locally so a no-op state push doesn't even touch the DOM.
  const positionSecond = Math.floor(state.position || 0)
  if (positionSecond !== lastRender.positionSecond) {
    refs.current.textContent = formatTime(state.position)
    refs.barFill.style.width = state.duration
      ? `${Math.min(100, (state.position / state.duration) * 100)}%`
      : '0%'
    lastRender.positionSecond = positionSecond
  }
}

const escapeHtml = (s: unknown) =>
  String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[c])

export const setVisible = (visible: boolean) => {
  if (visible) {
    ensureHost()
    renderState()
  } else if (host) {
    host.remove()
    host = undefined
    shadow = undefined
    refs = {} as Refs
  }
}

let listenerInstalled = false
let pendingSubscriptionInstalled = false

export const installPlayerUi = async () => {
  ensureHost()
  if (!pendingSubscriptionInstalled) {
    pendingSubscriptionInstalled = true
    subscribePendingAdds(() => refreshPendingRow())
  }
  // Pull initial state from the audio host.
  const response = await sendToWorker({ type: 'audio:get-state' })
  if (response?.state) {
    state = { ...state, ...response.state }
    renderState()
  } else if (response?.data?.state) {
    state = { ...state, ...response.data.state }
    renderState()
  }
  if (listenerInstalled) return
  listenerInstalled = true
  browser.runtime.onMessage.addListener((rawMessage: unknown) => {
    const message = rawMessage as { type?: string; state?: Partial<PlayerState> } | undefined
    if (message?.type === 'audio:state') {
      state = { ...state, ...message.state }
      renderState()
    }
  })
}
