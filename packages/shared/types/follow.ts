import type { StoreName } from './store'

/** The `store` object of an artist or label follow: `json_build_object` in `queryUserArtistFollows`/`queryUserLabelFollows`. */
export interface FollowStore {
  name: StoreName
  /** `store.store_id`. */
  id: number
  starred: boolean | null
  /** `store__artist_watch__user_id` / `store__label_watch__user_id`. */
  watchId: number
}

/** One element of GET /api/me/follows/artists: `queryUserArtistFollows` in back/routes/users/db.js. */
export interface ArtistFollow {
  name: string
  id: number
  storeArtistId: string
  /** Null for non-Bandcamp stores that have no artist page. */
  url: string | null
  store: FollowStore
}

/** One element of GET /api/me/follows/labels: `queryUserLabelFollows` in back/routes/users/db.js. */
export interface LabelFollow {
  name: string
  id: number
  storeLabelId: string
  url: string | null
  store: FollowStore
}

/** One element of GET /api/me/follows/playlists: `queryUserPlaylistFollows` in back/routes/users/db.js. */
export interface PlaylistFollow {
  /** Playlist type label and title joined with ': '. */
  title: string
  id: number
  storeName: StoreName
  playlistStoreId: string
  storeId: number
}

/** One element of `artists` or `labels` of GET /api/me/follows/suggestions: `queryArtistFollowSuggestions`. */
export interface FollowSuggestion {
  id: number
  name: string
  url: string
  storeName: StoreName
  /** Number of purchased tracks. */
  count: number
}

/** GET /api/me/follows/suggestions. */
export interface FollowSuggestionsResponse {
  artists: FollowSuggestion[]
  labels: FollowSuggestion[]
}
