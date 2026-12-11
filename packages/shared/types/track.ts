import type { StoreCode, StoreName } from './store'

/** Artist or remixer on a track: `authors`/`remixers` CTEs of the `track_details()` SQL function (back/db/migrations). */
export interface TrackArtist {
  id: number
  name: string
}

/** Label on a track: `labels` CTE of the `track_details()` SQL function. */
export interface TrackLabel {
  id: number
  name: string
}

/** Release on a track: `releases` CTE of the `track_details()` SQL function. */
export interface TrackRelease {
  id: number
  name: string
}

/** Musical key: `keys` CTE of `track_details()`; `system` is a `key_system_code` such as 'camelot' or 'open-key'. */
export interface TrackKey {
  system: string
  key: string
}

/** Genre on a track: `genres` CTE of the `track_details()` SQL function. */
export interface TrackGenre {
  id: number
  name: string
}

/**
 * Preview of a track: `previews` CTE of `track_details()`. On Bandcamp a preview streams the whole track, so its
 * `length_ms` and `end_ms` equal the track length. The time fields are null when the preview's window is unknown
 * (for example before a waveform was rendered).
 */
export interface Preview {
  id: number
  format: 'mp3' | 'mp4'
  /** Lower-cased store name. */
  store: StoreCode
  url: string
  waveforms: string[]
  length_ms: number | null
  start_ms: number | null
  end_ms: number | null
}

/** A track's presence in a store: `stores` CTE of the `track_details()` SQL function. */
export interface TrackStore {
  name: StoreName
  code: StoreCode
  /** `store.store_id`. */
  id: number
  /** `store__track_store_id`: the track's id in the store. */
  trackId: string
  url: string | null
  bpm: number | null
  release: { url: string | null }
}

/** The user's carts a track is in (`user_track_carts` CTE, JSON_AGG of `{ uuid }`). */
export interface TrackCartRef {
  uuid: string
}

/** `source.source_details` of the source the track was added from (free-form JSON, null when no source). */
export type TrackSourceDetails = Record<string, unknown> | null

/**
 * The row of the `track_details()` SQL function as stored in `track_details.track_details`, with the dates as ISO
 * strings after JSON serialisation. Base of every track shape the API returns.
 */
export interface TrackDetails {
  track_id: number
  title: string
  /** Milliseconds; null when the store gave none. */
  duration: number | null
  /** ISO date (`track_added::DATE`). */
  added: string
  artists: TrackArtist[]
  version: string | null
  labels: TrackLabel[]
  remixers: TrackArtist[]
  releases: TrackRelease[]
  keys: TrackKey[]
  genres: TrackGenre[]
  previews: Preview[]
  stores: TrackStore[]
  /** ISO date; earliest store release date. */
  released: string | null
  /** ISO date; earliest store publish date. */
  published: string | null
  source_details?: TrackSourceDetails
}

/**
 * A track as the search (GET /api/tracks?q=), the cart tracks (GET /api/me/carts/:id) and the notification event
 * endpoints return it: `track_details` row plus `id`, `heard` and `carts` (`searchForTracks` in
 * back/routes/shared/db/search.ts, `queryCartDetails` in back/routes/shared/db/cart.ts).
 */
export interface Track extends TrackDetails {
  id: number
  /** ISO timestamp of when the user heard the track; null when not heard. */
  heard: string | null
  carts: TrackCartRef[]
  /** Set on the results of a similarity search (`track:~<id>`). */
  similarity?: number
  /** Set on the tracks of a cart that has review on (GET /api/me/carts/:id). */
  reviewState?: 'accepted' | 'rejected' | null
  /** Set on the tracks of a cart (`track__cart_added`, ISO timestamp). */
  track__cart_added?: string
}

/** Weights and scores that explain a track's position in the "new" list: `score_details` of `queryUserTracks`. */
export interface ScoreDetailEntry {
  score: number | null
  weight: number | null
}

/** `score_details` of a track of the "new" list (`new_tracks_with_scores` CTE in back/routes/users/db.js). */
export interface ScoreDetails {
  artist: ScoreDetailEntry
  artist_follow: ScoreDetailEntry
  artist_collaboration: ScoreDetailEntry
  label_affinity: ScoreDetailEntry
  label: ScoreDetailEntry
  label_follow: ScoreDetailEntry
  date_added: ScoreDetailEntry
  date_released: ScoreDetailEntry
  date_published: ScoreDetailEntry
  artists_starred: number | null
  label_starred: boolean | null
}

/**
 * A track of the user's lists (GET /api/me/tracks and /api/me/tracks/{new,heard,recentlyAdded}): the
 * `tracks_with_details` CTE of `queryUserTracks` in back/routes/users/db.js. There `duration` is read with `->>` so
 * it arrives as a string, and the list rows also carry the joined score columns.
 */
export interface UserListTrack extends Omit<Track, 'duration' | 'track__cart_added' | 'reviewState' | 'similarity'> {
  duration: string | null
  /** Present on the "new" list only. */
  score?: number
  score_details?: ScoreDetails
  artists_starred?: number | null
  label_starred?: boolean | null
  /** Present on the "heard" list only (`recently_heard.user__track_heard`). */
  user__track_heard?: string | null
  /** Present on the "recentlyAdded" list only. */
  track_added?: string
}
