// Sentry first — side-effecting import so init runs before anything that can throw.
import './sentry'

import * as R from 'ramda'
import browser from './browser'
import { bandcampReleasesTransform } from './transforms/bandcamp'
import { beatportTracksTransform, beatportLibraryTransform } from './transforms/beatport'
import {
  clearTokens,
  completeLoginFromCallback,
  persistTokens,
  purgeLegacyTokens,
  resolveAccessToken,
  sendLogout,
  startExtensionLogin,
} from './auth'
import { ensureAudioHost, forwardToAudioHost, hasOwnDocument } from './audio-host'
import {
  assertJsonContentType,
  mergeReleases,
  parseFeedPage,
  parseFollowedArtistsPanel,
  parsePagedataUsername,
  partitionBandcampHosted,
  usernameFromBandcampUrl,
} from './content/bandcamp/feed-parse'
import { startBeatportRun, resumeBeatportRun } from './cart-push/beatport'
import { startBandcampRun, openNextBandcampBatch } from './cart-push/bandcamp'
import { readRun, clearRun, RunStatus, BANDCAMP_BATCH_SIZE_KEY } from './cart-push/state'
import { normalizeAppUrl } from './app-url'
import { fetchCartWithAllTracks } from './cart-tracks'
import type { BandcampRelease } from './content/bandcamp/types'
import type { BandcampFeedRelease } from './content/bandcamp/feed-parse'
import type { AudioTrack } from './audio-types'
import type { Runtime } from 'webextension-polyfill'
// Importing audio-player has no effect in a service-worker (no DOM) but
// installs the audio host inside the Firefox background page.
import './audio-player'

if (typeof DEFAULT_APP_URL !== 'string' || DEFAULT_APP_URL.length === 0) {
  throw new Error('DEFAULT_APP_URL is not configured at build time. Check webpack DefinePlugin / utils/config.ts.')
}

const BEATPORT_STORE_URL = 'https://www.beatport.com'
const BANDCAMP_STORE_URL = 'https://bandcamp.com'

const getAppUrl = async () => {
  const { appUrl } = (await browser.storage.local.get(['appUrl'])) as { appUrl?: string }
  // Normalize on read too: strips a trailing slash from a value stored before
  // Options started normalizing, or from a DEFAULT_APP_URL baked from a
  // FRONTEND_URL that ends in a slash — otherwise `${appUrl}${path}` double-slashes.
  return normalizeAppUrl(appUrl || DEFAULT_APP_URL)
}

const broadcast = (message: { type: string; [key: string]: unknown }) => browser.runtime.sendMessage(message).catch(() => {})

const setStatus = async (operationStatus: string, operationProgress: number) => {
  await browser.storage.local.set({ operationStatus, operationProgress })
  broadcast({ type: 'refresh' })
}

const clearStatus = async () => {
  await browser.storage.local.set({ operationStatus: '', operationProgress: 0 })
  broadcast({ type: 'done' })
}

interface ErrorPayload {
  message?: string
  stack?: string
  [key: string]: unknown
}

const handleError = async (error: ErrorPayload) => {
  await clearStatus()
  await browser.storage.local.set({ error })
  broadcast({ type: 'error', ...error })
}

const reportFailure = (storeUrl: string, path: string, e: unknown) =>
  handleError({
    message: `Failed to send ${path} from ${storeUrl}`,
    stack: JSON.stringify({ url: path, storeUrl, stack: (e as Error).stack, time: new Date().toUTCString() }),
  })

const postToFomoplayer = async ({
  path,
  body,
  storeUrl,
  statusLabel,
  chunkSize,
}: {
  path: string
  body: unknown[]
  storeUrl: string
  statusLabel: string
  chunkSize?: number
}) => {
  const appUrl = await getAppUrl()
  try {
    const accessToken = await resolveAccessToken(appUrl)
    if (!accessToken) throw new Error('Not authenticated. Please sign in again.')

    const chunks = chunkSize ? R.splitEvery(chunkSize, body) : [body]
    for (let i = 0; i < chunks.length; i += 1) {
      await setStatus(statusLabel, parseInt(String((i / chunks.length) * 100), 10))
      const response = await fetch(`${appUrl}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          authorization: `Bearer ${accessToken}`,
          'x-multi-store-player-store': storeUrl,
        },
        body: JSON.stringify(chunks[i]),
      })
      if (!response.ok) {
        const status = await response.text()
        throw new Error(`Response not ok, status: ${response.status} ${response.statusText} ${status}`)
      }
    }
    await clearStatus()
  } catch (e) {
    await reportFailure(storeUrl, path, e)
  }
}

const sendTracks = (storeUrl: string, type: string, tracks: unknown[]) =>
  postToFomoplayer({
    path: `/api/me/${type}`,
    body: tracks,
    storeUrl,
    statusLabel: 'Sending tracks',
    chunkSize: 100,
  })

const sendArtists = (storeUrl: string, artists: unknown[]) =>
  postToFomoplayer({
    path: `/api/me/follows/artists`,
    body: artists,
    storeUrl,
    statusLabel: 'Sending artists',
  })

const sendLabels = (storeUrl: string, labels: unknown[]) =>
  postToFomoplayer({
    path: `/api/me/follows/labels`,
    body: labels,
    storeUrl,
    statusLabel: 'Sending labels',
  })

let bandcampTracksCache: unknown[] = []
let currentBandcampReleaseIndex = 0
let bandcampReleases: BandcampFeedRelease[] = []
let bandcampTabId: number | undefined
let beatportTracksCache: unknown[] = []

const ingestBandcampFeedReleases = async ({ data, done }: { data: BandcampFeedRelease[]; done: boolean }) => {
  bandcampReleases = bandcampReleases.concat(data)
  if (done) await fetchNextBandcampItem()
}

// Read the body once and parse from text so we can re-log the raw payload
// when the parser rejects the shape. Without this, a shape mismatch from
// the worker fetch produces a typed error in the popup but no way to
// inspect what Bandcamp actually returned — which is the only useful
// signal when the endpoint silently changes shape on us.
// Bandcamp's JSON is untrusted and read defensively by the caller.
const fetchJsonForLogging = async (response: Response, label: string): Promise<any> => {
  const contentType = response.headers.get('content-type')
  const rawBody = await response.text()
  try {
    assertJsonContentType(contentType)
  } catch (e) {
    console.warn(
      `[bandcamp:scrape-feed] ${label}: non-JSON response`,
      'status=', response.status,
      'content-type=', contentType,
      'body=', rawBody.slice(0, 2000),
    )
    throw e
  }
  try {
    return JSON.parse(rawBody)
  } catch (e) {
    console.warn(
      `[bandcamp:scrape-feed] ${label}: JSON.parse failed`,
      'status=', response.status,
      'content-type=', contentType,
      'body=', rawBody.slice(0, 2000),
    )
    throw e
  }
}

const scrapeFeedFromWorker = async ({ pageCount = 5 } = {}) => {
  // Bandcamp's fan_dash_feed_updates expects older_than as a Unix timestamp
  // in SECONDS, not milliseconds. The endpoint feeds the value into a MySQL
  // DATETIME, and a millisecond value reads as a year far in the future
  // (`Mysql2.Error: Incorrect DATETIME value: '58315-...'`), which returns a
  // 200 JSON error envelope with no `stories` key. The original
  // content-script code also sent ms; the bug was masked until Bandcamp
  // started reporting the MySQL exception in the response body.
  let olderThan = Math.floor(Date.now() / 1000)
  const collectionResponse = await fetch('https://bandcamp.com/api/fan/2/collection_summary', {
    credentials: 'include',
  })
  if (!collectionResponse.ok) {
    throw new Error(`collection_summary failed: ${collectionResponse.status}`)
  }
  const collectionBody = await fetchJsonForLogging(collectionResponse, 'collection_summary')
  const fanId = collectionBody.fan_id
  if (!fanId) {
    console.warn('[bandcamp:scrape-feed] collection_summary returned no fan_id; full body=', collectionBody)
    throw new Error('Bandcamp collection_summary returned no fan_id — likely logged out from worker context.')
  }

  const nested = collectionBody && collectionBody.collection_summary
  let username =
    (nested && nested.username) ||
    usernameFromBandcampUrl(nested && nested.url) ||
    (collectionBody && collectionBody.fan && collectionBody.fan.username) ||
    (collectionBody && collectionBody.username) ||
    null
  if (!username) {
    console.info(
      '[bandcamp:scrape-feed] collection_summary did not expose username; falling back to pagedata.',
      'collection_summary top-level keys=', Object.keys(collectionBody || {}),
      'collection_summary nested fan keys=', collectionBody && collectionBody.fan
        ? Object.keys(collectionBody.fan)
        : '(no fan)',
      'collection_summary nested collection_summary keys=', nested && typeof nested === 'object'
        ? Object.keys(nested)
        : '(no nested collection_summary)',
    )
    const dashboardCandidates = [
      'https://bandcamp.com/',
      // login redirects to /<username> when already logged in; even when
      // the response body doesn't expose pagedata, response.url after the
      // redirect carries the username we need.
      'https://bandcamp.com/login',
    ]
    const probeReports: Record<string, unknown>[] = []
    for (const candidateUrl of dashboardCandidates) {
      try {
        const candidateResponse = await fetch(candidateUrl, { credentials: 'include' })
        const candidateBody = await candidateResponse.text()
        const candidateUsername =
          parsePagedataUsername(candidateBody) || usernameFromBandcampUrl(candidateResponse.url)
        const report = {
          url: candidateUrl,
          status: candidateResponse.status,
          finalUrl: candidateResponse.url,
          contentType: candidateResponse.headers.get('content-type'),
          bodyBytes: candidateBody.length,
          hasPagedata: candidateBody.includes('id="pagedata"'),
          hasIdentities: candidateBody.includes('"identities"'),
          parsedUsername: candidateUsername,
        }
        probeReports.push(report)
        console.info('[bandcamp:scrape-feed] username probe:', report)
        if (candidateUsername) {
          username = candidateUsername
          break
        }
      } catch (e) {
        const report = { url: candidateUrl, error: (e && (e as Error).message) || String(e) }
        probeReports.push(report)
        console.warn('[bandcamp:scrape-feed] username probe threw:', report)
      }
    }
    if (!username) {
      const summaryShape = {
        topKeys: Object.keys(collectionBody || {}),
        nestedFanKeys: collectionBody && collectionBody.fan ? Object.keys(collectionBody.fan) : null,
        nestedCollectionSummaryKeys:
          nested && typeof nested === 'object' ? Object.keys(nested) : null,
      }
      throw new Error(
        `Bandcamp could not determine a logged-in username — likely logged out from worker context. ` +
          `collection_summary=${JSON.stringify(summaryShape)} ` +
          `probes=${JSON.stringify(probeReports)}`,
      )
    }
  }

  const panelUrl = `https://bandcamp.com/${encodeURIComponent(username)}/feed`
  const panelResponse = await fetch(panelUrl, {
    credentials: 'include',
  })
  if (!panelResponse.ok) {
    throw new Error(`${panelUrl} (followed-artists panel) failed: ${panelResponse.status}`)
  }
  const panelHtml = await panelResponse.text()
  let panelReleases: BandcampFeedRelease[]
  try {
    panelReleases = parseFollowedArtistsPanel(panelHtml)
  } catch (e) {
    console.warn(
      '[bandcamp:scrape-feed] parseFollowedArtistsPanel rejected; status=',
      panelResponse.status,
      'content-type=', panelResponse.headers.get('content-type'),
      'body head=', panelHtml.slice(0, 2000),
    )
    throw e
  }
  const panelPartition = partitionBandcampHosted(panelReleases)
  if (panelPartition.dropped.length > 0) {
    console.warn(
      `[bandcamp:scrape-feed] panel: dropped ${panelPartition.dropped.length} custom-domain release(s) (manifest only permits *.bandcamp.com); urls=`,
      panelPartition.dropped.slice(0, 10).map((r) => r && r.item_url),
    )
  }
  await ingestBandcampFeedReleases({ data: panelPartition.kept, done: false })
  let accumulated = mergeReleases([], panelPartition.kept)

  for (let page = 1; page <= pageCount; page += 1) {
    const feedResponse = await fetch('https://bandcamp.com/fan_dash_feed_updates', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `fan_id=${fanId}&older_than=${olderThan}`,
    })
    if (!feedResponse.ok) {
      throw new Error(`fan_dash_feed_updates failed: ${feedResponse.status}`)
    }
    const feed = await fetchJsonForLogging(feedResponse, `fan_dash_feed_updates page=${page}`)
    await setStatus('Fetching releases', Math.round((page / pageCount) * 100))
    let parseResult: ReturnType<typeof parseFeedPage>
    try {
      parseResult = parseFeedPage(feed)
    } catch (e) {
      console.warn(
        `[bandcamp:scrape-feed] parseFeedPage rejected page=${page}; top-level keys=`,
        Object.keys(feed || {}),
        'fan_id used=', fanId,
        'feed.stories keys=', feed?.stories ? Object.keys(feed.stories) : '(no stories)',
        'full body=', JSON.stringify(feed).slice(0, 2000),
      )
      throw e
    }
    const fanDashPartition = partitionBandcampHosted(parseResult.releases)
    if (fanDashPartition.dropped.length > 0) {
      console.warn(
        `[bandcamp:scrape-feed] fan_dash_feed_updates page=${page}: dropped ${fanDashPartition.dropped.length} custom-domain release(s); urls=`,
        fanDashPartition.dropped.slice(0, 10).map((r) => r && r.item_url),
      )
    }
    const beforeMerge = accumulated.length
    accumulated = mergeReleases(accumulated, fanDashPartition.kept)
    const newOnly = accumulated.slice(beforeMerge)
    await ingestBandcampFeedReleases({ data: newOnly, done: page === pageCount })
    // TODO(types): `nextOlderThan` is undefined when the feed has no `oldest_story_date`; the next request then sends `older_than=undefined`.
    olderThan = parseResult.nextOlderThan as number
  }
}

const fetchBandcampReleaseInTab = async () => {
  if (typeof bandcampTabId !== 'number') return
  const waitForTralbumData = () =>
    new Promise((resolve, reject) => {
      const startedAt = Date.now()
      const tick = () => {
        if (window.TralbumData) return resolve(window.TralbumData)
        if (Date.now() - startedAt > 15000) return reject(new Error('TralbumData timeout'))
        setTimeout(tick, 100)
      }
      tick()
    })
  try {
    const [{ result } = {}] = await browser.scripting.executeScript({
      target: { tabId: bandcampTabId },
      world: 'MAIN',
      func: waitForTralbumData,
    })
    if (!result) {
      await handleError({ message: 'Bandcamp release page did not expose window.TralbumData' })
      return
    }
    await handleMessage({
      type: 'tracks',
      store: 'bandcamp',
      data: { type: 'tracks', tracks: result },
    } as WorkerMessage)
  } catch (e) {
    await handleError({ message: 'Failed to scrape Bandcamp release in tab', stack: (e as Error | undefined)?.stack || String(e) })
  }
}

const fetchNextBandcampItem = async () => {
  await setStatus(
    'Fetching tracks',
    parseInt(String((currentBandcampReleaseIndex / bandcampReleases.length) * 100), 10),
  )
  const itemUrl = bandcampReleases[currentBandcampReleaseIndex].item_url
  if (typeof bandcampTabId === 'number') {
    try {
      await browser.tabs.remove(bandcampTabId)
    } catch (_) {}
    bandcampTabId = undefined
  }
  const tab = await browser.tabs.create({ url: itemUrl, active: false })
  bandcampTabId = tab.id
  await fetchBandcampReleaseInTab()
}

interface ApiFetchOptions {
  method?: string
  body?: unknown
  query?: Record<string, unknown>
  storeUrl?: string
}

// API responses are untyped JSON; callers read only the fields they need.
const apiFetch = async (path: string, { method = 'GET', body, query, storeUrl }: ApiFetchOptions = {}): Promise<any> => {
  const appUrl = await getAppUrl()
  const accessToken = await resolveAccessToken(appUrl)
  if (!accessToken) throw new Error('Not authenticated')
  const url = new URL(`${appUrl}${path}`)
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v))
    }
  }
  const response = await fetch(url.toString(), {
    method,
    headers: {
      'Content-Type': 'application/json',
      authorization: `Bearer ${accessToken}`,
      ...(storeUrl ? { 'x-multi-store-player-store': storeUrl } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new Error(`${method} ${path} failed: ${response.status} ${response.statusText} ${text}`.trim())
  }
  if (response.status === 204) return null
  const contentType = response.headers.get('content-type') || ''
  return contentType.includes('application/json') ? response.json() : response.text()
}

const ingestBandcampReleases = async (releases: BandcampRelease[]) => {
  const transformed = bandcampReleasesTransform(releases)
  if (transformed.length === 0) return { tracks: [], mapping: {} }
  const result = await apiFetch('/api/me/tracks', {
    method: 'POST',
    body: transformed,
    storeUrl: BANDCAMP_STORE_URL,
    query: { return: 'mapping', skipOld: 'false' },
  })
  return { tracks: transformed, mapping: result?.mapping || {} }
}

const buildQueueItemsFromReleases = async (releases: BandcampRelease[]) => {
  const { mapping } = await ingestBandcampReleases(releases)
  const items: AudioTrack[] = []
  for (const release of releases) {
    const releaseUrl = release.url || release.item_url || ''
    const releaseTitle = release.current?.title || release.album_title || release.title || ''
    const releaseArtist = release.artist || release.band_name || ''
    const releaseArtUrl = release.art_id
      ? `https://f4.bcbits.com/img/a${release.art_id}_10.jpg`
      : null
    let releaseOrigin = ''
    try {
      releaseOrigin = releaseUrl ? new URL(releaseUrl, 'https://bandcamp.com').origin : ''
    } catch (_) {
      releaseOrigin = ''
    }
    const artistUrl = releaseOrigin || ''
    const rawLabelUrl = release.current?.label_url || release.label_url || null
    const labelUrl = rawLabelUrl && rawLabelUrl !== artistUrl ? rawLabelUrl : null
    for (const track of release.trackinfo || []) {
      if (!track || !track.file) continue
      const audioUrl = track.file['mp3-128'] || track.file['mp3-v0'] || Object.values(track.file)[0]
      if (!audioUrl) continue
      const bandcampId = String(track.id ?? track.track_id ?? '')
      let trackUrl = ''
      if (track.title_link && releaseOrigin) {
        try {
          trackUrl = new URL(track.title_link, releaseOrigin).toString()
        } catch (_) {
          trackUrl = ''
        }
      }
      if (!trackUrl) trackUrl = releaseUrl
      items.push({
        bandcampId,
        fomoplayerTrackId: bandcampId ? mapping[bandcampId] || null : null,
        audioUrl,
        title: track.title || '',
        artist: track.artist || releaseArtist,
        releaseTitle,
        releaseUrl,
        releaseArtUrl,
        trackUrl,
        artistUrl,
        labelUrl,
        durationMs: Math.round((track.duration || 0) * 1000),
      })
    }
  }
  return items
}

const reportTrackHeard = async (track: Pick<AudioTrack, 'fomoplayerTrackId'> | null | undefined) => {
  if (!track || !track.fomoplayerTrackId) return
  try {
    await apiFetch(`/api/me/tracks/${track.fomoplayerTrackId}`, {
      method: 'POST',
      body: { heard: true },
    })
  } catch (e) {
    console.warn('Failed to mark track heard', (e as Error | undefined)?.message)
  }
}

interface FomoCart {
  id: number
  name: string
  deleted?: boolean
  isPurchased?: boolean
  [key: string]: unknown
}

const getUserCarts = (): Promise<FomoCart[]> => apiFetch('/api/me/carts')

const updateCartContents = (cartId: number, operations: unknown[]) =>
  apiFetch(`/api/me/carts/${cartId}/tracks`, { method: 'PATCH', body: operations })

const createUserCart = (name: string) => apiFetch('/api/me/carts', { method: 'POST', body: { name } })

const findOrCreateWishlistCart = async () => {
  const carts = await getUserCarts()
  const existing = (carts || []).find((c) => c.name === 'Bandcamp wishlist')
  if (existing) return existing
  return createUserCart('Bandcamp wishlist')
}

const reconcileWishlistCart = async (wishlistReleases: BandcampRelease[]) => {
  const { mapping } = await ingestBandcampReleases(wishlistReleases)
  const wishlistTrackIds = [...new Set(Object.values(mapping).filter(Boolean))]
  const cart = await findOrCreateWishlistCart()
  // The server makes the cart match the wishlist; tracks already in the cart keep their added date.
  const { added, removed } = await apiFetch(`/api/me/carts/${cart.id}/tracks`, { method: 'PUT', body: wishlistTrackIds })
  return { cartId: cart.id, addedCount: added, removedCount: removed }
}

// Messages from the popup, content scripts and audio host; which fields are present depends on `type`.
interface WorkerMessage {
  type: string
  url: string
  releases?: BandcampRelease[]
  playNow?: boolean
  startIndex?: number
  autoplay?: boolean
  track?: Pick<AudioTrack, 'fomoplayerTrackId'>
  ids?: unknown
  name: string
  cartId: number
  trackIds?: (number | string)[]
  pageCount?: number
  store: string
  fomoplayerCartId: number
  text: string
  progress: number
  done?: boolean
  // Scraped store payloads (tracks, artists, labels); shape depends on `type` and `store`.
  data: any
  // `error` messages
  message?: string
  stack?: string
  // `auth-callback` messages
  code?: string
  state: string
  error?: string
  [key: string]: unknown
}

const handleMessage = async (message: WorkerMessage): Promise<unknown> => {
  if (message.type && message.type.startsWith('audio:')) {
    if (hasOwnDocument()) {
      // Firefox background page hosts audio-player; that handler responds.
      return undefined
    }
    return forwardToAudioHost(message)
  }
  if (message.type === 'bandcamp:auth-status') {
    const appUrl = await getAppUrl()
    const accessToken = await resolveAccessToken(appUrl)
    return { ok: true, loggedIn: Boolean(accessToken) }
  }
  if (message.type === 'bandcamp:fetch-html') {
    // Content scripts on label pages can't fetch a release page on a
    // different bandcamp subdomain due to page-origin CORS. The worker
    // operates with extension privileges + host permissions for
    // *.bandcamp.com, so it can pull the HTML and stream it back.
    try {
      const target = new URL(message.url, 'https://bandcamp.com')
      if (!/\.bandcamp\.com$/.test(target.hostname) && target.hostname !== 'bandcamp.com') {
        return { ok: false, error: 'Refusing to fetch non-bandcamp URL' }
      }
      const response = await fetch(target.toString(), { credentials: 'include' })
      if (!response.ok) return { ok: false, error: `HTTP ${response.status}` }
      const html = await response.text()
      return { ok: true, html }
    } catch (e) {
      return { ok: false, error: (e as Error | undefined)?.message || 'fetch failed' }
    }
  }
  if (message.type === 'bandcamp:enqueue' || message.type === 'bandcamp:set-queue') {
    const items = await buildQueueItemsFromReleases(message.releases || [])
    if (items.length === 0) return { ok: false, error: 'No playable tracks' }
    await ensureAudioHost()
    const audioMessage =
      message.type === 'bandcamp:enqueue'
        ? { type: 'audio:enqueue', tracks: items, playNow: !!message.playNow }
        : {
            type: 'audio:set-queue',
            tracks: items,
            startIndex: message.startIndex || 0,
            autoplay: message.autoplay !== false,
          }
    if (hasOwnDocument()) {
      await browser.runtime.sendMessage(audioMessage).catch(() => {})
    } else {
      await forwardToAudioHost(audioMessage).catch(() => {})
    }
    return { ok: true, items }
  }
  if (message.type === 'bandcamp:report-heard') {
    await reportTrackHeard(message.track)
    return { ok: true }
  }
  if (message.type === 'bandcamp:heard-lookup') {
    const ids = Array.isArray(message.ids) ? message.ids.map(String) : []
    if (ids.length === 0) return { ok: true, lookup: {} }
    try {
      const result = await apiFetch('/api/me/tracks/heard-lookup', {
        method: 'POST',
        body: { store: 'bandcamp', ids },
      })
      return { ok: true, lookup: result?.lookup || {} }
    } catch (e) {
      if (/Not authenticated/.test((e as Error | undefined)?.message || '')) {
        return { ok: true, lookup: {} }
      }
      return { ok: false, error: (e as Error | undefined)?.message || 'Heard lookup failed' }
    }
  }
  if (message.type === 'bandcamp:get-carts') {
    const carts = await getUserCarts()
    const releases = message.releases || []
    if (releases.length === 0) {
      return { ok: true, carts }
    }
    const items = await buildQueueItemsFromReleases(releases)
    const requestedIds = new Set(items.map((i) => i.fomoplayerTrackId).filter(Boolean))
    if (requestedIds.size === 0) {
      return { ok: true, carts: carts.map((c) => ({ ...c, containsTrackIds: [] })) }
    }
    const annotated = await Promise.all(
      (carts || []).map(async (cart) => {
        try {
          const detail = await fetchCartWithAllTracks(apiFetch, cart.id)
          const containsTrackIds = (detail?.tracks || [])
            .map((t) => t.id)
            .filter((id) => requestedIds.has(id))
          return { ...cart, containsTrackIds }
        } catch (e) {
          console.warn('Failed to fetch cart detail', cart?.id, (e as Error | undefined)?.message)
          return { ...cart, containsTrackIds: [] }
        }
      }),
    )
    return { ok: true, carts: annotated }
  }
  if (message.type === 'bandcamp:create-cart') {
    const cart = await createUserCart(message.name)
    return { ok: true, cart }
  }
  if (message.type === 'bandcamp:add-to-cart') {
    const items = await buildQueueItemsFromReleases(message.releases || [])
    const trackIds = items.map((i) => i.fomoplayerTrackId).filter(Boolean)
    if (trackIds.length === 0) return { ok: false, error: 'Could not resolve any tracks' }
    const operations = trackIds.map((trackId) => ({ op: 'add', trackId, addedAt: new Date().toISOString() }))
    await updateCartContents(message.cartId, operations)
    return { ok: true, addedCount: trackIds.length, addedTrackIds: trackIds }
  }
  if (message.type === 'bandcamp:remove-from-cart') {
    const operations = (message.trackIds || []).map((trackId) => ({ op: 'remove', trackId }))
    if (operations.length === 0) return { ok: true }
    await updateCartContents(message.cartId, operations)
    return { ok: true }
  }
  if (message.type === 'bandcamp:wishlist-sync') {
    const summary = await reconcileWishlistCart(message.releases || [])
    return { ok: true, ...summary }
  }
  if (message.type === 'bandcamp:scrape-feed') {
    try {
      await scrapeFeedFromWorker({ pageCount: message.pageCount || 5 })
      return { ok: true }
    } catch (e) {
      await handleError({ message: (e as Error | undefined)?.message || 'Bandcamp feed sync failed', stack: (e as Error | undefined)?.stack || String(e) })
      return { ok: false, error: (e as Error | undefined)?.message }
    }
  }
  if (message.type === 'cart-push:list-fomo-carts') {
    try {
      const carts = (await getUserCarts()) || []
      // Filter to non-deleted, non-purchased carts — the picker only shows
      // carts the user might want to actively push.
      const filtered = carts.filter((c) => !c.deleted && !c.isPurchased)
      return { ok: true, carts: filtered }
    } catch (e) {
      return { ok: false, error: (e as Error | undefined)?.message || 'Failed to list carts' }
    }
  }
  if (message.type === 'cart-push:start') {
    const existing = await readRun()
    if (existing && existing.status !== RunStatus.COMPLETED && existing.status !== RunStatus.FAILED) {
      return {
        ok: false,
        error: `A ${existing.store} push is in progress — wait or dismiss it before starting another`,
      }
    }
    const deps = { apiFetch, getAppUrl, setStatus, clearStatus }
    const { store, fomoplayerCartId } = message
    try {
      if (store === 'beatport') {
        return await startBeatportRun({ fomoplayerCartId }, deps)
      }
      if (store === 'bandcamp') {
        return await startBandcampRun({ fomoplayerCartId }, deps)
      }
      return { ok: false, error: `Unknown store: ${store}` }
    } catch (e) {
      return { ok: false, error: (e as Error | undefined)?.message || 'Cart-push start failed' }
    }
  }
  if (message.type === 'cart-push:open-next-batch') {
    return await openNextBandcampBatch()
  }
  if (message.type === 'cart-push:dismiss') {
    const existing = await readRun()
    if (existing && existing.status === RunStatus.RUNNING) {
      return { ok: false, error: 'Cannot dismiss a running cart push' }
    }
    await clearRun()
    return { ok: true }
  }
  if (message.type === 'operationStatus') {
    await setStatus(message.text, message.progress)
  } else if (message.type === 'clearError') {
    await clearStatus()
    await browser.storage.local.remove('error')
    broadcast({ type: 'refresh' })
  } else if (message.type === 'error') {
    await handleError(message)
  } else if (message.type === 'artists') {
    await sendArtists(BEATPORT_STORE_URL, message.data)
  } else if (message.type === 'labels') {
    await sendLabels(BEATPORT_STORE_URL, message.data)
  } else if (message.type === 'purchased') {
    if (message.store === 'beatport') {
      const transformed = beatportLibraryTransform(message.data)
      await sendTracks(BEATPORT_STORE_URL, 'purchased', transformed)
    }
  } else if (message.type === 'tracks') {
    if (message.store === 'beatport') {
      beatportTracksCache = beatportTracksCache.concat(message.data.tracks)
      if (message.done) {
        await sendTracks(BEATPORT_STORE_URL, message.data.type, beatportTracksTransform(beatportTracksCache))
        beatportTracksCache = []
      }
    } else if (message.store === 'bandcamp') {
      if (message.data.tracks) bandcampTracksCache.push(message.data.tracks)
      if (message.done || currentBandcampReleaseIndex === bandcampReleases.length - 1) {
        if (typeof bandcampTabId === 'number') {
          try {
            await browser.tabs.remove(bandcampTabId)
          } catch (_) {}
          bandcampTabId = undefined
        }
        await sendTracks(BANDCAMP_STORE_URL, message.data.type, bandcampReleasesTransform(bandcampTracksCache))
        currentBandcampReleaseIndex = 0
        bandcampTracksCache = []
        bandcampReleases = []
      } else {
        currentBandcampReleaseIndex += 1
        await fetchNextBandcampItem()
      }
    }
  } else if (message.type === 'releases') {
    bandcampReleases = bandcampReleases.concat(message.data)
    if (message.done) await fetchNextBandcampItem()
  } else if (message.type === 'logging-out') {
    const appUrl = await getAppUrl()
    await sendLogout(appUrl)
    broadcast({ type: 'refresh' })
  } else if (message.type === 'login') {
    const appUrl = await getAppUrl()
    try {
      await startExtensionLogin(appUrl)
    } catch (e) {
      console.warn('Extension login could not be started', e)
      broadcast({ type: 'login', success: false, error: (e as Error | undefined)?.message })
    }
  } else if (message.type === 'auth-callback') {
    try {
      const tokens = await completeLoginFromCallback(message)
      await persistTokens(tokens)
      broadcast({ type: 'login', success: true })
    } catch (e) {
      console.warn('Extension login failed', e)
      broadcast({ type: 'login', success: false, error: (e as Error | undefined)?.message })
    }
  }
}

// `runtime.sendMessage` only reaches extension contexts (worker, popup,
// offscreen, background page) — never content scripts. The audio host
// publishes its state via runtime.sendMessage, so we relay state pushes to
// every bandcamp tab via tabs.sendMessage so the in-page player UI repaints
// on timeupdate, queue mutations, seek, and track-change.
const relayAudioStateToBandcampTabs = async (message: unknown) => {
  try {
    const tabs = await browser.tabs.query({ url: 'https://*.bandcamp.com/*' })
    await Promise.all(
      (tabs || []).map((tab) =>
        typeof tab.id === 'number'
          ? browser.tabs.sendMessage(tab.id, message).catch(() => undefined)
          : undefined,
      ),
    )
  } catch (_) {}
}

browser.runtime.onMessage.addListener(((rawMessage: unknown, _sender, sendResponse) => {
  const message = rawMessage as WorkerMessage | undefined
  // The audio host emits `audio:state` broadcasts; relay them out to
  // content scripts (which can't receive runtime.sendMessage) and stop —
  // they aren't request/response.
  if (message?.type === 'audio:state') {
    relayAudioStateToBandcampTabs(message)
    return false
  }
  // On Firefox / Safari background pages the audio host shares this context
  // and registers its own listener for `audio:*` messages. Bow out so the
  // host's response isn't clobbered by ours.
  if (message?.type && message.type.startsWith('audio:') && hasOwnDocument()) {
    return false
  }
  Promise.resolve()
    .then(() => handleMessage(message as WorkerMessage))
    .then((result) => {
      if (result === undefined) return sendResponse({ ok: true })
      if (result && typeof result === 'object' && 'ok' in result) return sendResponse(result)
      return sendResponse({ ok: true, data: result })
    })
    .catch((e) => {
      console.error('Message handler failed', e)
      sendResponse({ ok: false, error: (e as Error | undefined)?.message })
    })
  return true
}) as Runtime.OnMessageListenerCallback) // the typings insist on `true`, but returning `false` is how a listener declines

const onServiceWorkerStart = async () => {
  const stored = await browser.storage.local.get([
    'enabledStores',
    'appUrl',
    BANDCAMP_BATCH_SIZE_KEY,
  ])
  const updates: Record<string, unknown> = {
    enabledStores: stored.enabledStores || { beatport: true, bandcamp: true },
    appUrl: stored.appUrl || DEFAULT_APP_URL,
  }
  // Default `bandcampCartPushBatchSize` to 10 on first install — but only
  // when the key is *missing*. A deliberate user-set `null` (blank in
  // Options, meaning "no batching") must not get clobbered back to 10.
  if (!(BANDCAMP_BATCH_SIZE_KEY in stored)) {
    updates[BANDCAMP_BATCH_SIZE_KEY] = 10
  }
  await browser.storage.local.set(updates)
  await purgeLegacyTokens()
  // Resume a Beatport run that was mid-loop when the worker idled. The
  // resume is a no-op for any other run state (Bandcamp awaiting-next-batch
  // does nothing here; Bandcamp resumes on the user's `Open next batch`
  // click). `runBeatportLoop` is re-entrant, so this is safe.
  await resumeBeatportRun({ apiFetch, getAppUrl, setStatus, clearStatus }).catch((e) =>
    console.warn('resumeBeatportRun failed', e),
  )
}

;(async () => {
  await onServiceWorkerStart()
})().catch((e) => console.error('Service worker initialisation failed', e))

if (browser.runtime && browser.runtime.onStartup) {
  browser.runtime.onStartup.addListener(() => {
    onServiceWorkerStart().catch((e) => console.error('Service worker onStartup failed', e))
  })
}
