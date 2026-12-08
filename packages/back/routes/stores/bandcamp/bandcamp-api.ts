import BPromise = require('bluebird')
import * as R from 'ramda'
import fomoplayerShared = require('fomoplayer_shared')
import jsdom = require('jsdom')
import vm = require('vm')

import type {
  BandcampRequestError,
  Callback,
  ClientItem,
  PageInfo,
  ReleaseIds,
  ReleaseInfo,
  RequestOptions,
  SearchApiResult,
  Tags,
  Tralbum,
} from './types'

const logger = fomoplayerShared.logger(__filename)
const { JSDOM } = jsdom

let suspendedUntil: Date | null = null
// What started the current pause, worded for the errors requests fail with while it lasts
let suspensionCause: string | null = null
let requestCount = 0
// Rate limits hit in a row without a successful request in between; each
// one doubles the pause so a lasting block is probed less and less often.
let consecutiveRateLimits = 0

// Bandcamp sits behind Fastly, which answers requests that carry Node's default
// User-Agent (or a spoofed browser one) from datacenter addresses with a
// JavaScript "Client Challenge" page instead of the real page. Probing from
// Railway on 2026-11-01: a product/version token followed by a parenthetical
// comment gets the real page, a bare token or a browser string is challenged.
// Override with BANDCAMP_USER_AGENT if Bandcamp's rules change again.
const USER_AGENT = process.env.BANDCAMP_USER_AGENT || 'ReleaseTracker/1.0 (compatible; release feed)'
const withUserAgent = (headers: Record<string, string> = {}) => ({ 'User-Agent': USER_AGENT, ...headers })

const SUSPENSION_MS = 10 /* minutes */ * 60 * 1000
const MAX_SUSPENSION_MS = 2 /* hours */ * 60 * 60 * 1000
const suspensionMs = (consecutive: number) => Math.min(SUSPENSION_MS * 2 ** Math.max(consecutive - 1, 0), MAX_SUSPENSION_MS)

// Space requests out instead of firing a job's whole batch at once: bursts
// from one datacenter address are what Bandcamp's edge flags. Requests wait in
// a queue and are let through one at a time, MIN_REQUEST_INTERVAL_MS apart.
// A priority request (a listener pressing play) does not wait in the queue: it
// goes out at once, but it takes the slot, so the queued requests wait a full
// interval after it.
let minRequestIntervalMs = Number(process.env.BANDCAMP_MIN_REQUEST_INTERVAL_MS ?? 2000)
let lastRequestAt = 0
const requestQueue: Array<() => void> = []
let queueTimer: NodeJS.Timeout | null = null
const releaseQueuedRequests = (): void => {
  if (queueTimer || requestQueue.length === 0) return
  const wait = lastRequestAt + minRequestIntervalMs - Date.now()
  if (wait > 0) {
    queueTimer = setTimeout(() => {
      queueTimer = null
      releaseQueuedRequests()
    }, wait)
    return
  }
  lastRequestAt = Date.now()
  requestQueue.shift()!()
  releaseQueuedRequests()
}
const waitForRequestSlot = ({ priority = false }: { priority?: boolean } = {}): Promise<void> => {
  if (priority) {
    lastRequestAt = Date.now()
    return Promise.resolve()
  }
  return new Promise<void>((resolve) => {
    requestQueue.push(resolve)
    releaseQueuedRequests()
  })
}

// The challenge page comes back with HTTP 200, so it has to be recognised from
// its body: a "Client Challenge" title and assets served under /_fs-ch-<id>/.
const isChallengePage = (html: unknown) =>
  typeof html === 'string' && (/<title>\s*Client Challenge\s*<\/title>/i.test(html) || html.includes('/_fs-ch-'))

// TODO(types): `scrapeJSON` is not used anywhere; `'s'` is passed to `match` instead of `RegExp`, so it is ignored
const scrapeJSON = R.curry((pattern: string, string: string) => {
  const match = (string as any).match(new RegExp(pattern), 's') // eslint-disable-line @typescript-eslint/no-explicit-any -- the second argument is ignored at runtime (see TODO above)
  if (match === null) {
    throw new Error('No match for pattern')
  }

  return vm.runInNewContext(match[1], {})
})

const extractJSON = (selector: string, attribute: string | undefined, dom: jsdom.JSDOM) => {
  const element = dom.window.document.querySelector(selector)
  if (element === null) {
    throw new Error(`No element matching ${selector} on page "${dom.window.document.title}"`)
  }
  const text = attribute ? element.getAttribute(attribute) : element.textContent
  return JSON.parse(text as string)
}

// A Bandcamp subdomain ("band" page) is either an artist or a label, but many
// labels run on a plain band account, so the obvious signals don't always
// catch them. We treat a page as a label when any of these hold:
//   - it has an `/artists` roster link (proper label accounts), or
//   - the page data carries is_label=true, or
//   - its discography lists releases by 2+ distinct artists (the per-tile
//     `artist-override` names) — the tell-tale of a label-run band account.
const isLabelAccount = (dom: jsdom.JSDOM) => {
  const blob = dom.window.document.querySelector('#pagedata')?.getAttribute('data-blob')
  return blob ? /"is_label"\s*:\s*true/.test(blob) : false
}

const distinctOverrideArtistCount = (dom: jsdom.JSDOM) =>
  new Set(
    Array.from(dom.window.document.querySelectorAll('#music-grid .artist-override'))
      .map((el) => (el.textContent as string).trim().toLowerCase())
      .filter(Boolean),
  ).size

const detectPageType = (dom: jsdom.JSDOM): 'label' | 'artist' => {
  if (dom.window.document.querySelector('[href="/artists"]') !== null) return 'label'
  if (isLabelAccount(dom)) return 'label'
  if (distinctOverrideArtistCount(dom) >= 2) return 'label'
  return 'artist'
}

// Heuristic sanity check: a Bandcamp page's artist/label name usually
// resembles its subdomain ("Ivy Lab" -> ivylab, "Fokuz Recordings" ->
// fokuzrecordings). A large divergence is a signal that the page may have
// been mis-typed (a label parsed as an artist or vice versa) and that
// releases fetched from it risk being attributed to the wrong entity, so we
// surface it in the log rather than failing.
const NAME_SUBDOMAIN_SIMILARITY_THRESHOLD = 0.5

const normalizeName = (value: string | null | undefined) => (value || '').toLowerCase().replace(/[^a-z0-9]/g, '')

const getSubdomain = (url: string) => {
  try {
    return new URL(url).hostname.split('.')[0]
  } catch (_) {
    return ''
  }
}

const levenshtein = (a: string, b: string) => {
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  let curr: number[] = new Array(b.length + 1)
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
    }
    ;[prev, curr] = [curr, prev]
  }
  return prev[b.length]
}

// 1 = identical (or one contains the other), 0 = completely different.
const nameSubdomainSimilarity = (name: string | null | undefined, subdomain: string) => {
  const a = normalizeName(name)
  const b = normalizeName(subdomain)
  if (!a || !b) return 1 // not enough to compare -> don't warn
  if (a === b || a.includes(b) || b.includes(a)) return 1
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length)
}

const warnOnNameSubdomainMismatch = (url: string, pageType: string, pageName: string | null) => {
  const subdomain = getSubdomain(url)
  const similarity = nameSubdomainSimilarity(pageName, subdomain)
  if (similarity < NAME_SUBDOMAIN_SIMILARITY_THRESHOLD) {
    logger.warn(`Bandcamp ${pageType} name differs significantly from its subdomain; releases may be misattributed`, {
      url,
      pageType,
      pageName,
      subdomain,
      similarity: Number(similarity.toFixed(2)),
    })
  }
}

// Every rejection Bandcamp's edge gives this client (429, 403, or an HTTP 200
// client challenge page) is one condition: the client is being throttled. It
// pauses all Bandcamp requests and is logged once, here, when the pause
// starts. Requests made while paused fail fast with a quiet error so callers
// can stop without logging the same condition again.
// Only a 429 or 403 is called a rate limit; a challenge page or a refused stream is named as what it was.
const describeSuspension = (reason: string) => {
  if (/^HTTP (429|403)$/.test(reason)) return `Bandcamp rate limited (${reason})`
  if (reason === 'client challenge page') return 'Bandcamp served a client challenge page'
  return `Bandcamp refused a request (${reason})`
}

const startSuspension = (url: string, reason: string) => {
  consecutiveRateLimits++
  const pauseMs = suspensionMs(consecutiveRateLimits)
  suspendedUntil = new Date(Date.now() + pauseMs)
  suspensionCause = describeSuspension(reason)
  logger.warn(
    `${suspensionCause} after ${requestCount} requests, at ${url}. ` +
      `Pausing Bandcamp requests for ${Math.round(pauseMs / 60000)} min until ${suspendedUntil.toISOString()}` +
      (consecutiveRateLimits > 1 ? ` (${consecutiveRateLimits} pauses in a row)` : ''),
  )
  const error: BandcampRequestError = new Error(`${suspensionCause}; requests paused until ${suspendedUntil.toISOString()}`)
  error.isRateLimit = true
  error.requestCount = requestCount
  error.retryAfter = suspendedUntil
  return error
}

const throwIfSuspended = () => {
  if (!suspendedUntil) return
  if (suspendedUntil.getTime() < Date.now()) {
    suspendedUntil = null
    suspensionCause = null
    requestCount = 0
    return
  }
  const error: BandcampRequestError = new Error(`Bandcamp requests are paused until ${suspendedUntil.toISOString()} (${suspensionCause})`)
  error.isRateLimit = true
  error.isSuspended = true
  error.retryAfter = suspendedUntil
  throw error
}

const getPageSource = async (url: string, { priority, ...options }: RequestOptions = {}): Promise<string> => {
  throwIfSuspended()
  await waitForRequestSlot({ priority })
  requestCount++
  const res = await fetch(url, { method: 'GET', ...options, headers: withUserAgent(options.headers) })
  if ([429, 403].includes(res.status)) {
    const error: BandcampRequestError = startSuspension(url, `HTTP ${res.status}`)
    error.statusCode = res.status
    throw error
  }
  if (!res.ok) {
    const error: BandcampRequestError = new Error(`Request to ${url} failed with status ${res.status}`)
    error.statusCode = res.status
    throw error
  }
  const text = await res.text()
  if (isChallengePage(text)) {
    // Parsed as a page it would look like an artist with no releases, and
    // hammering on would only keep us flagged.
    const error: BandcampRequestError = startSuspension(url, 'client challenge page')
    error.isChallenge = true
    error.statusCode = res.status
    throw error
  }
  consecutiveRateLimits = 0
  return text
}

// Requests a track's audio stream. The mobile endpoint's stream URLs are bandcamp.com/stream_redirect links, so a
// download is a request to the same edge that rate-limits the pages: it waits for a request slot and honours the
// pause like any other request, and fetch follows the redirect to the CDN. Resolves with the response of an audio
// stream. A 403 or 410 is returned to the caller, which looks the release up again once in case the signed URL
// expired, and reports a second refusal with suspendRequests. A 429 or a challenge page pauses Bandcamp requests.
const fetchStream = async (url: string, { priority, ...options }: RequestOptions = {}) => {
  throwIfSuspended()
  await waitForRequestSlot({ priority })
  requestCount++
  const res = await fetch(url, { method: 'GET', ...options, headers: withUserAgent(options.headers) })
  if (res.status === 429) {
    const error: BandcampRequestError = startSuspension(url, 'HTTP 429')
    error.statusCode = 429
    throw error
  }
  if (!res.ok) return res
  if (/text\/html/i.test(res.headers.get('content-type') || '')) {
    const text = await res.text()
    if (isChallengePage(text)) {
      const error: BandcampRequestError = startSuspension(url, 'client challenge page')
      error.isChallenge = true
      throw error
    }
    const error: BandcampRequestError = new Error(`Stream ${url} answered with a page instead of audio`)
    error.statusCode = res.status
    throw error
  }
  consecutiveRateLimits = 0
  return res
}

const suspendRequests = (url: string, reason: string) => startSuspension(url, reason)

const isRateLimited = () => {
  return suspendedUntil !== null && suspendedUntil.getTime() >= Date.now()
}

const getReleaseInfo = (dom: jsdom.JSDOM) => extractJSON('[data-tralbum]', 'data-tralbum', dom)
const scrapeRelease = async (itemUrl: string, { priority }: { priority?: boolean } = {}) => {
  const dom = new JSDOM(await getPageSource(itemUrl, { priority }))
  const pageName = getName(dom)
  const pageType = detectPageType(dom)
  warnOnNameSubdomainMismatch(itemUrl, pageType, pageName)
  return { ...getReleaseInfo(dom), url: itemUrl, pageType, pageName }
}

// Bandcamp stream URLs are signed for one track (the signature covers the track id), so there is no token that could
// be reused across tracks. Measured on 2026-11-15: a stream_redirect URL (what the mobile endpoint returns) issued 13
// days earlier still redirected to a playable stream; only the CDN URL it redirects to expires, 24 h after the
// redirect. stream-urls.js stores stream_redirect URLs per preview and trusts them for
// BANDCAMP_STREAM_URL_REFRESH_AGE_DAYS (13 by default).
const DAY_MS = 24 * 60 * 60 * 1000
const STREAM_URL_REFRESH_AGE_MS = Number(process.env.BANDCAMP_STREAM_URL_REFRESH_AGE_DAYS ?? 13) * DAY_MS

const isRedirectStreamUrl = (url: string) => {
  try {
    return new URL(url).pathname.endsWith('/stream_redirect')
  } catch {
    return false
  }
}

// Fetches a release's details. With priority (a listener pressing play) its requests skip the queue.
const fetchRelease = async (itemUrl: string, { priority = false }: { priority?: boolean } = {}): Promise<ReleaseInfo> => {
  const resolved = await resolveRelease(itemUrl, { priority })
  let releaseInfo: ReleaseInfo
  if (!resolved) {
    logger.warn(`Release ${itemUrl} is not listed on its /music page, scraping the release page instead`)
    releaseInfo = await scrapeRelease(itemUrl, { priority })
  } else {
    const { ids, pageType, pageName } = resolved
    warnOnNameSubdomainMismatch(itemUrl, pageType, pageName)
    releaseInfo = { ...tralbumToReleaseInfo(await getTralbumDetails(ids, { priority }), itemUrl), pageType, pageName }
  }
  return releaseInfo
}

const getRelease = (itemUrl: string, callback: Callback<ReleaseInfo>) => {
  return fetchRelease(itemUrl)
    .then((releaseInfo) => callback(null, releaseInfo))
    .catch((e: BandcampRequestError) => {
      if (!e.isRateLimit) logger.error(`Fetching release from ${itemUrl} failed: ${e.message}`, { statusCode: e.statusCode })
      callback(e)
    })
}

const getName = (dom: jsdom.JSDOM): string | null => {
  const siteNameElement = dom.window.document.querySelector('[property="og:site_name"]')
  const nameFromTitle = dom.window.document.title && dom.window.document.title.split(' | ')[1]
  return (siteNameElement !== null && siteNameElement.getAttribute('content')) || nameFromTitle
}

const getReleaseUrls = (host: string, dom: jsdom.JSDOM) => {
  const items = dom.window.document.querySelectorAll('#music-grid a, .featured-grid a, .results-grid-item a')
  return Array.from(items).map((i) => new URL(i.getAttribute('href') as string, host).toString())
}

// Release pages are served as a Fastly client challenge to this backend (see
// isChallengePage), so release details come from Bandcamp's JSON endpoint
// instead. It needs the ids a /music page already lists for every release:
// each grid tile carries data-item-id="album-<id>" / "track-<id>" and
// data-band-id, and the tiles beyond the first page sit in the grid's
// data-client-items JSON. The index is keyed by the release URL without query
// or hash so label-page hrefs with ?label=…&tab=music resolve as well.
const TRALBUM_DETAILS_URL = 'https://bandcamp.com/api/mobile/24/tralbum_details'
const RELEASE_INDEX_TTL_MS = 10 /* minutes */ * 60 * 1000
const knownReleaseIds = new Map<string, ReleaseIds>() // normalized release url -> { type, id, bandId }
const indexedPages = new Map<string, { pageType: string; pageName: string | null; fetchedAt: number }>() // origin -> { pageType, pageName, fetchedAt }

const normalizeReleaseUrl = (url: string, base: string) => {
  const u = new URL(url, base)
  return `${u.origin}${u.pathname.replace(/\/$/, '')}`
}

const parseReleaseIndex = (host: string, dom: jsdom.JSDOM) => {
  const index = new Map<string, ReleaseIds>()
  const doc = dom.window.document
  for (const tile of doc.querySelectorAll('#music-grid li[data-item-id][data-band-id], .featured-grid li[data-item-id][data-band-id]')) {
    const link = tile.querySelector('a[href]')
    const [, type, id] = (tile.getAttribute('data-item-id') || '').match(/^(album|track)-(\d+)$/) || []
    if (!link || !type) continue
    index.set(normalizeReleaseUrl(link.getAttribute('href') as string, host), {
      type: type as ReleaseIds['type'],
      id,
      bandId: tile.getAttribute('data-band-id') as string,
    })
  }
  const clientItems = doc.querySelector('#music-grid[data-client-items]')?.getAttribute('data-client-items')
  if (clientItems) {
    try {
      for (const { id, type, band_id, page_url } of JSON.parse(clientItems) as ClientItem[]) {
        if (id && (type === 'album' || type === 'track') && band_id && page_url) {
          index.set(normalizeReleaseUrl(page_url, host), { type, id: String(id), bandId: String(band_id) })
        }
      }
    } catch (e) {
      logger.warn('Could not parse Bandcamp data-client-items', { host, error: (e as Error).message })
    }
  }
  return index
}

const rememberPage = (url: string, dom: jsdom.JSDOM) => {
  const origin = new URL(url).origin
  for (const [releaseUrl, ids] of parseReleaseIndex(origin, dom)) knownReleaseIds.set(releaseUrl, ids)
  const page = { pageType: detectPageType(dom), pageName: getName(dom), fetchedAt: Date.now() }
  indexedPages.set(origin, page)
  return page
}

const resetReleaseIndex = () => {
  knownReleaseIds.clear()
  indexedPages.clear()
}

// Find the ids of a release, fetching its subdomain's /music page when the
// release has not been seen on an indexed page recently.
const resolveRelease = async (itemUrl: string, { priority = false }: { priority?: boolean } = {}) => {
  const origin = new URL(itemUrl).origin
  const key = normalizeReleaseUrl(itemUrl, origin)
  const page = indexedPages.get(origin)
  if (!knownReleaseIds.has(key) && !(page && Date.now() - page.fetchedAt < RELEASE_INDEX_TTL_MS)) {
    rememberPage(origin, new JSDOM(await getPageSource(origin + '/music', { priority })))
  }
  const ids = knownReleaseIds.get(key)
  if (!ids) return null
  const { pageType, pageName } = indexedPages.get(origin) || { pageType: 'artist', pageName: null }
  return { ids, pageType, pageName }
}

// Bandcamp's pages format dates as "12 Sep 2025 00:00:00 GMT"; the JSON
// endpoint sends epoch seconds. Keep the page format so downstream stays equal.
const bandcampDate = (epochSeconds: number | null | undefined) =>
  epochSeconds ? new Date(epochSeconds * 1000).toUTCString().replace(/^\w+, /, '') : null

// Shape the JSON endpoint's response like the data-tralbum blob scraped from a
// release page, which is what bandcampReleasesTransform consumes.
const tralbumToReleaseInfo = (tralbum: Tralbum, itemUrl: string, now = Date.now()): ReleaseInfo => {
  const bandName = tralbum.band?.name || null
  const releaseDate = bandcampDate(tralbum.release_date)
  // The endpoint carries no publish date. A release already out was published
  // no later than its release date; a preorder is "published" from the moment
  // it is seen, which is what the page's publish_date meant.
  const publishDate = bandcampDate(Math.min(tralbum.release_date || Infinity, Math.floor(now / 1000)))
  return {
    id: tralbum.id,
    item_type: tralbum.type === 't' ? 'track' : 'album',
    url: itemUrl,
    artist: tralbum.tralbum_artist || bandName,
    art_id: tralbum.art_id,
    album_release_date: releaseDate,
    current: {
      id: tralbum.id,
      type: tralbum.type,
      title: tralbum.title,
      band_id: tralbum.band?.band_id,
      release_date: releaseDate,
      publish_date: publishDate,
    },
    trackinfo: (tralbum.tracks || []).map((track) => {
      // The page blob only names an artist on tracks that override the band's
      // name, and prefixes the title with it ("Artist - Title"), which the
      // releases transform parses for authors. The endpoint repeats the band
      // name on the other tracks and keeps the title bare, so rebuild the
      // page's convention here.
      const artist = track.band_name && track.band_name !== bandName ? track.band_name : null
      return {
        id: track.track_id,
        track_id: track.track_id,
        title: artist ? `${artist} - ${track.title}` : track.title,
        track_num: track.track_num,
        duration: track.duration,
        artist,
        file: track.streaming_url?.['mp3-128'] ? { 'mp3-128': track.streaming_url['mp3-128'] } : null,
        title_link: track.track_url || null,
      }
    }),
  }
}

const getTralbumDetails = async (
  { bandId, type, id }: ReleaseIds,
  { priority = false }: { priority?: boolean } = {},
): Promise<Tralbum> => {
  const text = await getPageSource(TRALBUM_DETAILS_URL, {
    priority,
    method: 'POST',
    body: JSON.stringify({ band_id: Number(bandId), tralbum_type: type === 'track' ? 't' : 'a', tralbum_id: Number(id) }),
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
  })
  const tralbum = JSON.parse(text)
  if (!tralbum || !Array.isArray(tralbum.tracks)) {
    throw new Error(`Unexpected tralbum_details response for ${type} ${id}: ${text.slice(0, 200)}`)
  }
  return tralbum
}

const getIdFromUrl = (url: string) => url.substring(0, url.indexOf('.'))

const getPageInfo = (url: string, callback: Callback<PageInfo>) => {
  const id = getIdFromUrl(url)
  getPageSource(url + '/music')
    .then((res) => {
      const dom = new JSDOM(res)
      rememberPage(url, dom)
      return callback(null, {
        id,
        name: getName(dom),
        type: detectPageType(dom),
        releaseUrls: getReleaseUrls(url, dom),
      })
    })
    .catch((e) => {
      callback(e)
    })
}

const getTagUrl = function (tags: Tags) {
  return `https://bandcamp.com/discover/${tags.genre}${tags.format ? `/${tags.format}` : ''}${
    tags.subgenre ? `?tags=${tags.subgenre}` : ''
  }`
}

const getTagsFromUrl = function (playlistUrl: string): Tags {
  const match = playlistUrl.match(/^https:\/\/bandcamp.com\/discover\/(([^/?]+)\/?)?([^/?]*)?(\?tags=([^/?]+))?/)
  const subgenre = match![5]
  const format = match![3]
  const genre = match![2]
  return { genre, subgenre, format }
}

// A Bandcamp tag playlist is the discover page for one or more tags, e.g.
// https://bandcamp.com/discover/drum-bass or .../bass-music+drum-bass+dubstep.
// Slugify a free-text query into such a tag term so any search can offer the
// matching "Music tagged with ..." playlist.
const getTagSlug = (query: string | null | undefined) =>
  (query || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9+]+/g, '-')
    .replace(/^-+|-+$/g, '')

const getTagName = (tags: Tags) => {
  const term = [tags.genre, tags.subgenre].filter((part) => part && part !== 'all').join('+')
  return `Music tagged with ${term || 'all music'}${tags.format ? ` (${tags.format})` : ''}`
}

const getTagDetails = (tags: Tags, callback: Callback<{ id: string; name: string }>) => {
  callback(null, {
    id: getTagUrl(tags),
    name: getTagName(tags),
  })
}

// The discover page is rendered client-side, so its HTML no longer carries any
// release links. Query the JSON endpoint the page itself calls instead.
const DISCOVER_API_URL = 'https://bandcamp.com/api/discover/1/discover_web'
const DISCOVER_RESULT_COUNT = 60
// Ids of the discover page's format filter, keyed by the slug used in its URL.
const discoverCategoryIds: Record<string, number> = { all: 0, digital: 1, vinyl: 2, cd: 3, cassette: 4, tshirt: 5 }

const getDiscoverParams = (tags: Tags) => ({
  category_id: discoverCategoryIds[tags.format as string] ?? 0,
  tag_norm_names: [tags.genre, tags.subgenre]
    .filter((part) => part && part !== 'all')
    .flatMap((part) => (part as string).split('+')),
  geoname_id: 0,
  slice: 'top',
  time_facet_id: null,
  cursor: '*',
  size: DISCOVER_RESULT_COUNT,
  include_result_types: ['a', 's'],
})

const getDiscoverReleaseUrls = ({ results }: { results: Array<{ item_url: string }> }) =>
  R.uniq(
    results.map(({ item_url }) => {
      const url = new URL(item_url)
      url.searchParams.delete('from')
      return url.toString()
    }),
  )

const getTagReleases = (tags: Tags, callback: Callback<{ id: string; name: string; releaseUrls: string[] }>) => {
  const parsedTags: Tags = tags instanceof String ? JSON.parse(tags as unknown as string) : tags
  return getPageSource(DISCOVER_API_URL, {
    method: 'POST',
    body: JSON.stringify(getDiscoverParams(parsedTags)),
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
  })
    .then((res) => {
      return callback(null, {
        id: getTagUrl(parsedTags),
        name: getTagName(parsedTags),
        releaseUrls: getDiscoverReleaseUrls(JSON.parse(res)),
      })
    })
    .catch((e) => callback(e))
}

const getPageDetails = (url: string, callback: Callback<{ id: string; name: string | null; type: 'label' | 'artist' }>) => {
  return getPageSource(url)
    .then((res) => {
      const dom = new JSDOM(res)
      if (/\/music\/?$/.test(new URL(url).pathname)) rememberPage(url, dom)
      return callback(null, {
        id: getIdFromUrl(url),
        name: getName(dom),
        type: detectPageType(dom),
      })
    })
    .catch((e) => {
      callback(e)
    })
}

const mapSearchResults = ({ auto: { results } }: { auto: { results: SearchApiResult[] } }) =>
  results.map(({ is_label, item_url_path, item_url_root, id, name, img }) => ({
    type: is_label ? 'label' : 'artist',
    url: item_url_path || item_url_root,
    id,
    name,
    img,
  }))

const SEARCH_API_URL = 'https://bandcamp.com/api/bcsearch_public_api/1/autocomplete_elastic'

// Through getPageSource so a search honours the pause and its challenge page is recognised. Someone is waiting for
// the results, so the request does not queue behind the fetch jobs.
const getSearchResults = (query: string, callback: Callback<ReturnType<typeof mapSearchResults>>) => {
  return getPageSource(SEARCH_API_URL, {
    priority: true,
    method: 'POST',
    body: JSON.stringify({
      search_text: query,
      search_filter: 'b',
      fan_id: null,
      full_page: false,
    }),
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
  })
    .then((res) => {
      callback(null, mapSearchResults(JSON.parse(res)))
    })
    .catch((e: BandcampRequestError) => {
      if (!e.isRateLimit) logger.error(`Searching for ${query} failed: ${e.message}`, { statusCode: e.statusCode })
      logger.silly(e)
      callback(e)
    })
}

const resetRequestCount = () => {
  requestCount = 0
}

const getRequestCount = () => requestCount

// Test support: clear a suspension left behind by an earlier request.
const resetRateLimit = () => {
  suspendedUntil = null
  suspensionCause = null
  requestCount = 0
  consecutiveRateLimits = 0
}

// BPromise.promisifyAll adds an `...Async` function (returning a promise) for each callback-style function.
interface PromisifiedApi {
  getReleaseAsync(itemUrl: string): Promise<ReleaseInfo>
  getArtistAsync(url: string): Promise<PageInfo>
  getLabelAsync(url: string): Promise<PageInfo>
  getTagDetailsAsync(tags: Tags): Promise<{ id: string; name: string }>
  getTagReleasesAsync(tags: Tags): Promise<{ id: string; name: string; releaseUrls: string[] }>
  getPageDetailsAsync(url: string): Promise<{ id: string; name: string | null; type: 'label' | 'artist' }>
  getSearchResultsAsync(query: string): Promise<ReturnType<typeof mapSearchResults>>
}

const bandcampApi = {
  ...(BPromise.promisifyAll({
    getRelease,
    getArtist: getPageInfo,
    getLabel: getPageInfo,
    getTagDetails,
    getTagReleases,
    getPageDetails,
    getSearchResults,
  }) as unknown as PromisifiedApi),
  fetchRelease,
  fetchStream,
  suspendRequests,
  static: {
    isRedirectStreamUrl,
    streamUrlRefreshAgeMs: STREAM_URL_REFRESH_AGE_MS,
    setMinRequestInterval: (ms: number) => {
      minRequestIntervalMs = ms
    },
    getTagsFromUrl,
    getTagName,
    getTagUrl,
    getTagSlug,
    getDiscoverParams,
    getDiscoverReleaseUrls,
    isChallengePage,
    parseReleaseIndex,
    tralbumToReleaseInfo,
    resetReleaseIndex,
    isRateLimited,
    suspensionMs,
    resetRequestCount,
    resetRateLimit,
    getRequestCount,
    userAgent: USER_AGENT,
    nameSubdomainSimilarity,
    getSubdomain,
    nameSubdomainSimilarityThreshold: NAME_SUBDOMAIN_SIMILARITY_THRESHOLD,
  },
}

export = bandcampApi
