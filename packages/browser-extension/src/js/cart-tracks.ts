// A Fomo Player cart with every one of its tracks, as `{ ...cart, tracks }`. `GET /api/me/carts/<id>` returns the cart
// and one page of its tracks (`{ cart, tracks, page }`), so this follows the pages until the whole cart has been read.

export const CART_PAGE_SIZE = 500

export interface FomoplayerCart {
  id?: number | string
  name?: string
  tracks?: FomoplayerCartTrack[]
  [key: string]: unknown
}

export interface FomoplayerCartTrack {
  id: number | string
  title?: string
  artists?: { name?: string }[]
  stores?: { code?: string; name?: string; trackId?: unknown; url?: unknown }[]
  [key: string]: unknown
}

interface CartPageResponse {
  cart: FomoplayerCart
  tracks: FomoplayerCartTrack[]
  page: { total: number }
}

export type CartApiFetch = (path: string) => Promise<CartPageResponse | null | undefined>

export const fetchCartWithAllTracks = async (
  apiFetch: CartApiFetch,
  cartId: number | string,
): Promise<FomoplayerCart | null> => {
  let cart: FomoplayerCart | null = null
  const tracks: FomoplayerCartTrack[] = []
  for (;;) {
    const response: CartPageResponse | null | undefined = await apiFetch(`/api/me/carts/${cartId}?offset=${tracks.length}&limit=${CART_PAGE_SIZE}`)
    if (!response) return cart
    cart = response.cart
    tracks.push(...response.tracks)
    if (response.tracks.length < CART_PAGE_SIZE || tracks.length >= response.page.total) break
  }
  return { ...cart, tracks }
}
