import { getAccessToken, _reset } from './beatport-token'
import { genreById } from './genres'

/**
 * Thin client for the Beatport v4 catalog API (api.beatport.com/v4).
 *
 * Replaces the previous www.beatport.com page scraping, which Beatport put
 * behind a Cloudflare managed challenge. Every request carries a Bearer token
 * from the app-level token manager and retries once after a forced re-auth on
 * 401.
 */

const API_BASE = 'https://api.beatport.com/v4'
const PER_PAGE = 100

// A Beatport catalog response: `results` of a list route, `next` for the following page. The entities inside are
// third-party payloads, so they stay `unknown` here and the transforms that read them take them as such.
interface BeatportResponse {
  results: any[] // eslint-disable-line @typescript-eslint/no-explicit-any -- third-party payload, read by the extension transforms
  next?: string | null
  [key: string]: any // eslint-disable-line @typescript-eslint/no-explicit-any -- third-party payload
}

interface BeatportRequestError extends Error {
  statusCode?: number
  isRateLimit?: boolean
}

const apiGet = async (path: string, { retried = false }: { retried?: boolean } = {}): Promise<BeatportResponse> => {
  const token = await getAccessToken()
  const response = await fetch(`${API_BASE}${path}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  })
  if (response.status === 401 && !retried) {
    _reset()
    return apiGet(path, { retried: true })
  }
  if (!response.ok) {
    // Carry the HTTP status on the error so callers can distinguish a definitive
    // 404 (mark the artist/label missing, stop retrying) from a transient failure
    // (5xx/network: re-throw and retry next cycle) or rate limiting (back off).
    // See routes/shared/tracks.js updateArtistTracks/updateLabelTracks.
    const err: BeatportRequestError = new Error(
      `Beatport API request failed (${response.status}) for ${path}: ${(await response.text()).slice(0, 200)}`,
    )
    err.statusCode = response.status
    if (response.status === 429) err.isRateLimit = true
    throw err
  }
  return (await response.json()) as BeatportResponse
}

// Playlists are followed by storefront URL (the playlist regex is a catch-all).
// The only followable Beatport playlists are top-100 lists; resolve the kind +
// numeric id so the right v4 catalog route can be built:
//   /genre/{slug}/{id}/top-100  -> genre top 100 (/catalog/genres/{id}/top/100/)
//   /top-100                    -> overall top 100 (/catalog/tracks/top/100/)
// The /top-100 suffix on genre URLs is optional so legacy bare /genre/{slug}/{id}
// follows keep working until the migration appends it.
type ParsedPlaylist = { kind: 'genre-top'; id: string } | { kind: 'top' }

const parsePlaylistUrl = (url: string): ParsedPlaylist | null => {
  let match
  if ((match = url.match(/beatport\.com\/genre\/[^/]+\/(\d+)(?:\/top-100)?\/?(?:[?#]|$)/))) {
    return { kind: 'genre-top', id: match[1] }
  }
  if (/beatport\.com\/top-100\/?(?:[?#]|$)/.test(url)) {
    return { kind: 'top' }
  }
  return null
}

const requireParsedPlaylist = (url: string) => {
  const parsed = parsePlaylistUrl(url)
  if (!parsed) throw new Error(`Unsupported Beatport playlist URL for the v4 API: ${url}`)
  return parsed
}

// Both top-100 routes page at 10 tracks by default, so ask for the full list.
const playlistTracksPath = (url: string) => {
  const parsed = requireParsedPlaylist(url)
  const route = parsed.kind === 'genre-top' ? `/catalog/genres/${parsed.id}/top/100/` : `/catalog/tracks/top/100/`
  return `${route}?per_page=${PER_PAGE}`
}

// Top-100 lists have no detail endpoint that carries a name, so synthesise one
// from the cached genre catalog.
const synthesizedPlaylistName = (parsed: ParsedPlaylist) => {
  if (parsed.kind === 'top') return 'Beatport Top 100'
  const genre = genreById(parsed.id)
  return genre ? `${genre.name} Top 100` : `Beatport Genre ${parsed.id} Top 100`
}

const bpApi = {
  parsePlaylistUrl,
  playlistTracksPath,

  search: (query: string) => apiGet(`/catalog/search/?q=${encodeURIComponent(query)}`),

  getArtist: (artistId: string | number) => apiGet(`/catalog/artists/${artistId}/`),
  getLabel: (labelId: string | number) => apiGet(`/catalog/labels/${labelId}/`),

  getPlaylist: (url: string) => Promise.resolve({ name: synthesizedPlaylistName(requireParsedPlaylist(url)) }),

  getArtistTracks: async (artistId: string | number, page = 1) =>
    (await apiGet(`/catalog/artists/${artistId}/tracks/?page=${page}&per_page=${PER_PAGE}&order_by=-publish_date`))
      .results,

  // Labels have no nested tracks route; filter the tracks collection by label.
  getLabelTracks: async (labelId: string | number, page = 1) =>
    (await apiGet(`/catalog/tracks/?label_id=${labelId}&page=${page}&per_page=${PER_PAGE}&order_by=-publish_date`))
      .results,

  getPlaylistTracks: async (url: string) => (await apiGet(playlistTracksPath(url))).results,

  // Full genre catalog, following pagination. Used by the genre-drift job.
  getGenres: async () => {
    const results: BeatportResponse['results'] = []
    let next: string | null = `/catalog/genres/?per_page=200`
    while (next) {
      const data: BeatportResponse = await apiGet(next)
      results.push(...(data.results ?? []))
      next = data.next ? data.next.replace(API_BASE, '') : null
    }
    return results
  },

  getTrack: (trackId: string | number) => apiGet(`/catalog/tracks/${trackId}/`),

  // The tracks collection accepts a comma-separated id filter. Callers should
  // still match results by id, as missing/unreleased ids are silently dropped.
  getTracksByIds: async (trackIds: Array<string | number>) =>
    (await apiGet(`/catalog/tracks/?id=${trackIds.join(',')}&per_page=${trackIds.length}`)).results,

  getTracksByIsrc: async (isrc: string) => (await apiGet(`/catalog/tracks/?isrc=${encodeURIComponent(isrc)}`)).results,
}

export = bpApi
