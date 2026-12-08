// Resolve a Fomo Player cart into per-store push queues.
//
// Each track row from `GET /api/me/carts/<id>` exposes a `stores` array
// (built by the `track_details` SQL function). For each row we pick the
// store-specific identifier:
//   - Beatport: `entry.trackId` (the `store__track_store_id`, parseable as
//     integer — Beatport's API `item_id`).
//   - Bandcamp: `entry.url` (the `store__track_url`, the track page URL).
//
// Tracks lacking the identifier go into `notOnStore`; the rest become the
// `queue`.

import { fetchCartWithAllTracks } from '../cart-tracks'
import type { CartApiFetch, FomoplayerCartTrack } from '../cart-tracks'
import type { BandcampQueueItem, BeatportQueueItem, CartPushStore, CartPushTrackMeta } from './state'

type StoreEntry = NonNullable<FomoplayerCartTrack['stores']>[number]

export interface ResolveDeps {
  apiFetch: CartApiFetch
  getAppUrl?: () => Promise<string> | string
}

const formatArtist = (artists: FomoplayerCartTrack['artists']) => {
  if (!Array.isArray(artists) || artists.length === 0) return ''
  return artists.map((a) => a && a.name).filter(Boolean).join(', ')
}

const findStoreEntry = (stores: FomoplayerCartTrack['stores'], storeCode: string): StoreEntry | null => {
  if (!Array.isArray(stores)) return null
  return (
    stores.find((s) => s && (s.code === storeCode || (s.name && s.name.toLowerCase() === storeCode))) || null
  )
}

const beatportItemId = (entry: StoreEntry | null) => {
  if (!entry) return null
  const raw = entry.trackId
  if (raw === null || raw === undefined || raw === '') return null
  const n = Number(raw)
  return Number.isInteger(n) && n > 0 ? n : null
}

const bandcampUrl = (entry: StoreEntry | null) => {
  if (!entry) return null
  const url = entry.url
  if (typeof url !== 'string' || url.length === 0) return null
  return url
}

const fomoplayerTrackUrl = (appUrl: string, trackId: number | string) =>
  `${appUrl.replace(/\/+$/, '')}/tracks?q=${encodeURIComponent(`track:${trackId}`)}`

export interface ResolvedCart<T> {
  queue: T[]
  notOnStore: CartPushTrackMeta[]
  cartName: string
}

export async function resolveCartTracks(
  args: { store: 'beatport'; fomoplayerCartId: number | string },
  deps: ResolveDeps,
): Promise<ResolvedCart<BeatportQueueItem>>
export async function resolveCartTracks(
  args: { store: 'bandcamp'; fomoplayerCartId: number | string },
  deps: ResolveDeps,
): Promise<ResolvedCart<BandcampQueueItem>>
export async function resolveCartTracks(
  { store, fomoplayerCartId }: { store: CartPushStore; fomoplayerCartId: number | string },
  deps: ResolveDeps,
): Promise<ResolvedCart<BeatportQueueItem | BandcampQueueItem>> {
  const { apiFetch, getAppUrl } = deps
  const cart = await fetchCartWithAllTracks(apiFetch, fomoplayerCartId)
  const appUrl = getAppUrl ? await getAppUrl() : ''
  const tracks = (cart && cart.tracks) || []
  const cartName = (cart && cart.name) || ''
  const queue: (BeatportQueueItem | BandcampQueueItem)[] = []
  const notOnStore: CartPushTrackMeta[] = []
  for (const track of tracks) {
    const entry = findStoreEntry(track && track.stores, store)
    const artist = formatArtist(track && track.artists)
    const title = (track && track.title) || ''
    const fpUrl = appUrl ? fomoplayerTrackUrl(appUrl, track.id) : ''
    const meta = { trackId: track.id, artist, title, fomoplayerUrl: fpUrl }
    if (store === 'beatport') {
      const itemId = beatportItemId(entry)
      if (itemId === null) {
        notOnStore.push(meta)
      } else {
        queue.push({ ...meta, itemId })
      }
    } else if (store === 'bandcamp') {
      const url = bandcampUrl(entry)
      if (url === null) {
        notOnStore.push(meta)
      } else {
        queue.push({ ...meta, url })
      }
    } else {
      throw new Error(`Unknown store: ${store}`)
    }
  }
  return { queue, notOnStore, cartName }
}
