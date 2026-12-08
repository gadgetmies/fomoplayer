// A release (or other story) from Bandcamp's feed or followed-artists panel. Only the fields read here are named.
export interface BandcampFeedRelease {
  story_type?: string
  item_url?: string
  item_id?: number | string
  [key: string]: unknown
}

interface BandcampFeed {
  stories?: { entries?: unknown; oldest_story_date?: number }
}

export const FEED_SHAPE_MESSAGE =
  'Bandcamp feed endpoint returned an unexpected shape — try re-logging in to bandcamp.com or file a bug.'

export class FeedShapeError extends Error {
  constructor(message = FEED_SHAPE_MESSAGE) {
    super(message)
    this.name = 'FeedShapeError'
  }
}

export const isJsonContentType = (contentType: unknown): boolean =>
  typeof contentType === 'string' && /^application\/json/i.test(contentType.trim())

export const assertJsonContentType = (contentType: unknown) => {
  if (!isJsonContentType(contentType)) {
    throw new FeedShapeError()
  }
}

export const parseFeedPage = (
  rawFeed: unknown,
): { releases: BandcampFeedRelease[]; nextOlderThan: number | undefined } => {
  const feed = rawFeed as BandcampFeed | null | undefined
  const entries = feed && feed.stories && feed.stories.entries
  if (!Array.isArray(entries)) {
    throw new FeedShapeError()
  }
  const releases = entries.filter(({ story_type: storyType }) => storyType === 'nr')
  const nextOlderThan = feed!.stories!.oldest_story_date
  return { releases, nextOlderThan }
}

const HTML_ENTITY_MAP: Record<string, string> = {
  quot: '"',
  '#34': '"',
  amp: '&',
  '#39': "'",
  apos: "'",
  lt: '<',
  gt: '>',
}

const decodeHtmlEntities = (s: string) =>
  s.replace(/&(quot|amp|#39|apos|lt|gt|#34);/g, (_, entity: string) => HTML_ENTITY_MAP[entity] || `&${entity};`)

const PANEL_SENTINEL = 'id="new-releases-vm"'
const NEW_RELEASE_LI_RE = /<li\b[^>]*\bclass="[^"]*\bnew-release\b[^"]*"[^>]*>/gi
const DATA_ITEM_JSON_RE = /\bdata-item-json="([^"]*)"/i

export const parseFollowedArtistsPanel = (html: unknown): BandcampFeedRelease[] => {
  if (typeof html !== 'string' || !html.includes(PANEL_SENTINEL)) {
    throw new FeedShapeError()
  }
  const items: BandcampFeedRelease[] = []
  let match: RegExpExecArray | null
  NEW_RELEASE_LI_RE.lastIndex = 0
  while ((match = NEW_RELEASE_LI_RE.exec(html)) !== null) {
    const dataMatch = DATA_ITEM_JSON_RE.exec(match[0])
    if (!dataMatch) continue
    const decoded = decodeHtmlEntities(dataMatch[1])
    try {
      items.push(JSON.parse(decoded))
    } catch (e) {
      console.warn(
        '[bandcamp:scrape-feed] panel parser dropped item:',
        e && (e as Error).message,
        'raw=', decoded.slice(0, 200),
      )
    }
  }
  return items
}

const PAGEDATA_DATA_BLOB_RE = /<div\s+id="pagedata"[^>]*\bdata-blob="([^"]+)"/i

// Bandcamp profile URLs have the shape https://bandcamp.com/<username>(/...)?.
// Reject paths that look like reserved subpages (login, discover, api/...) so
// we don't accidentally extract those as usernames when a fetch is redirected
// somewhere unexpected. Real usernames are kebab-case and never contain dots.
const RESERVED_PATHS = new Set([
  'login',
  'logout',
  'signup',
  'discover',
  'feed',
  'wishlist',
  'api',
  'help',
  'tag',
  'tags',
  'search',
  'embed',
  'pro',
  'subscribe',
])

export const usernameFromBandcampUrl = (url: unknown): string | null => {
  if (typeof url !== 'string') return null
  const match = /^https?:\/\/(?:www\.)?bandcamp\.com\/([^/?#]+)/i.exec(url.trim())
  if (!match) return null
  const candidate = match[1]
  if (!candidate || candidate.includes('.') || RESERVED_PATHS.has(candidate.toLowerCase())) return null
  return candidate
}

export const parsePagedataUsername = (html: unknown): string | null => {
  if (typeof html !== 'string') return null
  const match = PAGEDATA_DATA_BLOB_RE.exec(html)
  if (!match) return null
  let blob: { identities?: { fan?: { username?: unknown; url?: unknown } } } | null
  try {
    blob = JSON.parse(decodeHtmlEntities(match[1]))
  } catch (e) {
    return null
  }
  const fan = blob && blob.identities && blob.identities.fan
  if (!fan) return null
  if (typeof fan.username === 'string' && fan.username.length > 0) return fan.username
  return usernameFromBandcampUrl(fan.url)
}

export const isBandcampHostedUrl = (url: unknown): boolean => {
  if (typeof url !== 'string' || url.length === 0) return false
  const match = /^https?:\/\/([^/?#]+)/i.exec(url.trim())
  if (!match) return false
  const host = match[1].toLowerCase()
  return host === 'bandcamp.com' || host === 'www.bandcamp.com' || host.endsWith('.bandcamp.com')
}

// Custom-domain releases (e.g. shallnotfade.co.uk) cannot be scraped by the
// per-release tab flow because executeScript requires the host in
// manifest host_permissions, which are deliberately scoped to *.bandcamp.com.
// Returns { kept, dropped } so callers can log how much coverage they lose.
export const partitionBandcampHosted = (releases: unknown) => {
  const kept: BandcampFeedRelease[] = []
  const dropped: BandcampFeedRelease[] = []
  if (!Array.isArray(releases)) return { kept, dropped }
  for (const release of releases) {
    const url = release && release.item_url
    if (!url || isBandcampHostedUrl(url)) {
      kept.push(release)
    } else {
      dropped.push(release)
    }
  }
  return { kept, dropped }
}

export const releaseKey = (rawRelease: unknown): string | null => {
  if (!rawRelease || typeof rawRelease !== 'object') return null
  const release = rawRelease as BandcampFeedRelease
  if (release.item_url) return `url:${release.item_url}`
  if (release.item_id != null) return `id:${release.item_id}`
  return null
}

export const mergeReleases = (...lists: unknown[]): BandcampFeedRelease[] => {
  const seenUrls = new Set<string>()
  const seenIds = new Set<string>()
  const out: BandcampFeedRelease[] = []
  for (const list of lists) {
    if (!Array.isArray(list)) continue
    for (const release of list) {
      if (!release || typeof release !== 'object') {
        out.push(release)
        continue
      }
      const url = release.item_url || null
      const id = release.item_id != null ? String(release.item_id) : null
      if (url == null && id == null) {
        out.push(release)
        continue
      }
      if ((url && seenUrls.has(url)) || (id && seenIds.has(id))) continue
      if (url) seenUrls.add(url)
      if (id) seenIds.add(id)
      out.push(release)
    }
  }
  return out
}
