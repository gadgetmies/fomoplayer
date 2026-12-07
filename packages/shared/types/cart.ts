import type { Track } from './track'
import type { StoreName } from './store'

/** One element of `storeDetails` of a cart: `cart_store_details` CTE in back/routes/shared/db/cart.js. */
export interface CartStoreDetails {
  /** `cart__store_cart_store_id`: the cart's (playlist's) id in the store. */
  id: string | null
  url: string | null
  storeName: StoreName
  versionId: string | null
}

/** One element of GET /api/me/carts: `queryUserCartDetails` in back/routes/shared/db/cart.js. */
export interface Cart {
  id: number
  name: string
  isDefault: boolean
  isPublic: boolean
  isPurchased: boolean
  uuid: string
  storeDetails: CartStoreDetails[]
  trackCount: number
}

/** Review state counts of a cart: `queryCartReviewCounts` in back/routes/shared/db/cart.js. */
export interface CartReviewCounts {
  toReview: number
  accepted: number
  rejected: number
  all: number
}

/** Number of a cart's tracks per store: `queryCartStoreCounts` in back/routes/shared/db/cart.js. */
export interface CartStoreCount {
  store: StoreName
  count: number
}

/** `cart` of GET /api/me/carts/:id: `queryCartDetails`; `review` only with the review query. */
export interface CartWithReview extends Omit<Cart, 'trackCount'> {
  trackCount: number
  review?: { enabled: boolean; counts: CartReviewCounts; storeCounts: CartStoreCount[] }
}

/** Paging info of a list response: `{ offset, limit, total }`. */
export interface Page {
  offset: number
  limit: number
  total: number
}

/** Response of GET /api/me/carts/:id: `queryCartDetails` in back/routes/shared/db/cart.js. */
export interface CartDetailsResponse {
  cart: CartWithReview
  tracks: Track[]
  page: Page
  meta: Record<string, never>
}
