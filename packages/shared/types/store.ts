/** Store code as in `store.code` of a track and `?store=` filters: the lower-cased `store_name` of the `store` table. */
export type StoreCode = 'beatport' | 'bandcamp' | 'spotify'

/** `store.store_name` as stored (migrations insert 'Beatport', 'Bandcamp', 'Spotify'). */
export type StoreName = 'Beatport' | 'Bandcamp' | 'Spotify'

/** One element of GET /api/stores (`queryStores` in back/routes/stores/db.js). */
export interface StoreDetails {
  storeName: StoreName
  id: number
  purchaseAvailable: boolean
  searchUrl: string | null
}
