import type { Page } from './cart'
import type { Track, UserListTrack } from './track'

/** Names of the user's track lists (`USER_TRACK_LISTS` in back/routes/users/db.js). */
export type UserTrackListName = 'new' | 'heard' | 'recentlyAdded'

/** `meta` of the user's track list responses: `queryUserTracks` in back/routes/users/db.js. */
export interface UserTracksMeta {
  totalTracks: number
  /** ISO timestamp; pass back as `notHeardBefore` to keep the lists stable. */
  notHeardBefore: string
}

/** One list of GET /api/me/tracks: `{ tracks, page }`. */
export interface UserTrackListPage {
  tracks: UserListTrack[]
  page: Page
}

/** GET /api/me/tracks: `queryUserTracks` in back/routes/users/db.js. */
export interface UserTracksResponse {
  lists: Record<UserTrackListName, UserTrackListPage>
  meta: UserTracksMeta
}

/** GET /api/me/tracks/{new,heard,recentlyAdded}: one list page plus `meta`. */
export interface UserTrackListResponse extends UserTrackListPage {
  meta: UserTracksMeta
}

/** GET /api/tracks?q=: `searchForTracks` in back/routes/shared/db/search.ts. */
export interface SearchTracksResponse {
  tracks: Track[]
  total: number
  limit: number
  offset: number
}

/** POST /api/me/tracks/heard-lookup (extension): `{ lookup }`, keyed by the store's track id; null when unknown. */
export interface HeardLookupResponse {
  lookup: Record<string, { trackId: number; heard: string | null } | null>
}

/** GET /api/me/notifications/events/unread-count. */
export interface UnreadCountResponse {
  count: number
}
