import type { StoreName } from './store'
import type { Track } from './track'

/** One element of GET /api/me/notifications (search notifications): `queryNotifications` in back/routes/users/db.js. */
export interface SearchNotification {
  id: number
  /** Search text; `artist:<id>` / `label:<id>` for notifications on an artist or label. */
  text: string
  storeName: StoreName
  purchaseAvailable: boolean
  /** Artist or label name when `text` is `artist:<id>`/`label:<id>`, else `text`. */
  displayName: string
}

/** One element of GET /api/me/notifications/audio-samples: `queryNotificationAudioSamples` in back/routes/users/db.js. */
export interface NotificationAudioSample {
  id: number
  url: string
  objectKey: string
  fileSize: number
  fileType: string
  filename: string
  createdAt: string
  waveformUrl: string | null
  waveformObjectKey: string | null
  durationMs: number | null
  matchCount: number
}

/** Why a notification event fired: `queryNotificationEvents` in back/routes/shared/db/notification-events.ts. */
export type NotificationEventReason =
  | { type: 'sample'; sampleId: number; filename: string }
  | { type: 'search'; notificationId: number; text: string; displayName: string }

/** One element of GET /api/me/notifications/events: `queryNotificationEvents` in back/routes/shared/db/notification-events.ts. */
export interface NotificationEvent {
  id: number
  createdAt: string
  read: boolean
  reason: NotificationEventReason
  /** Null when the track no longer has details. */
  track: Track | null
}

/** One element of GET /api/me/notifications/audio-samples/:id/matches: `querySampleMatches` (same file). */
export interface SampleMatch extends Track {
  match: {
    previewId: number
    score: number
    offsetSeconds: number
    tempoFactor: number
    matchedAt: string
  }
  unread: boolean
}

/** An artist or label the user does not follow yet that is common among a sample's similar tracks: `tallyFollowSuggestions`. */
export interface SampleFollowSuggestion {
  type: 'artist' | 'label'
  id: number
  name: string
  /** Number of the similar tracks the entity appears on. */
  count: number
}

/**
 * GET /api/me/notifications/audio-samples/:id/similar: `querySampleSimilarTracks` in
 * back/routes/shared/db/sample-similarity.js. `pending` is true while the sample has no embedding yet; each track
 * carries `similarity` (1 minus the audio distance).
 */
export interface SampleSimilarResponse {
  tracks: Track[]
  follow: SampleFollowSuggestion[]
  pending: boolean
}
