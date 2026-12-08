import type { StoreName } from './store'

/** GET /api/auth/me. */
export interface AuthUser {
  id: number
}

/** GET /api/me (`router.get('/')` in back/routes/users/api.js). */
export interface UserCapabilities {
  isAdmin: boolean
}

/** GET /api/me/settings: `queryUserSettings` in back/routes/users/db.js. */
export interface UserSettings {
  email: string | null
  emailVerified: boolean
}

/** One element of GET /api/me/authorizations: `queryAuthorizations` in back/routes/users/db.js. */
export interface StoreAuthorization {
  store_name: StoreName
  has_write_access: boolean
}

/** One element of GET /api/me/score-weights: `queryUserScoreWeights` in back/routes/users/db.js. */
export interface ScoreWeight {
  /** `user_track_score_weight_code`, for example 'artist', 'label_follow', 'date_added'. */
  property: string
  weight: number
}
