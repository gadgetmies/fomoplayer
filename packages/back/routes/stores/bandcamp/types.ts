// Types of the Bandcamp API client (bandcamp-api.ts) and what it returns.

// The errors this module throws for rate limits and failed requests carry these extra fields.
export interface BandcampRequestError extends Error {
  isRateLimit?: boolean
  isSuspended?: boolean
  isChallenge?: boolean
  statusCode?: number
  requestCount?: number
  retryAfter?: Date
}

// Options of a request: fetch's, plus `priority` (skips the request queue).
export interface RequestOptions extends Omit<RequestInit, 'headers' | 'priority'> {
  priority?: boolean
  headers?: Record<string, string>
}

export type Callback<T> = (error: Error | null, result?: T) => void

// What the /music listing of a page says about a release, enough to ask the tralbum_details endpoint for it.
export interface ReleaseIds {
  type: 'album' | 'track'
  id: string
  bandId: string
}

// An element of a /music grid's data-client-items JSON.
export interface ClientItem {
  id?: number | string
  type?: string
  band_id?: number | string
  page_url?: string
}

// Response of the mobile tralbum_details endpoint: only the fields read here.
export interface Tralbum {
  id: number
  type: string
  title: string
  art_id: number
  release_date?: number | null
  tralbum_artist?: string
  band?: { name?: string; band_id?: number }
  tracks: Array<{
    track_id: number
    title: string
    track_num: number
    duration: number
    band_name?: string
    track_url?: string
    streaming_url?: Record<string, string>
  }>
}

// The release as bandcampReleasesTransform consumes it (shaped like the data-tralbum blob of a release page).
// The scraped page blob carries more fields than this endpoint-built one, so the rest stays open.
export interface ReleaseInfo {
  id: number
  item_type: string
  url: string
  artist: string | null | undefined
  art_id: number
  album_release_date: string | null
  current: {
    id: number
    type: string
    title: string
    band_id: number | undefined
    release_date: string | null
    publish_date: string | null
  }
  trackinfo: Array<{
    id: number
    track_id: number
    title: string
    track_num: number
    duration: number
    artist: string | null
    file: Record<string, string> | null
    title_link: string | null
  }>
  pageType?: string
  pageName?: string | null
  [key: string]: unknown
}

export interface PageInfo {
  id: string
  name: string | null
  type: 'label' | 'artist'
  releaseUrls: string[]
}

export interface Tags {
  genre?: string
  subgenre?: string
  format?: string
}

export interface SearchApiResult {
  is_label?: boolean
  item_url_path?: string
  item_url_root: string
  id: number
  name: string
  img?: string
}

