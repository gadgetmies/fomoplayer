import type { FomoplayerCart, FomoplayerCartTrack } from '../../src/js/cart-tracks'

// A `GET /api/me/carts/<id>` response for a cart given as { ...fields, tracks }: the cart and all its tracks on one page.
export const cartResponse = ({
  tracks = [],
  ...cart
}: { tracks?: FomoplayerCartTrack[] } & Omit<FomoplayerCart, 'tracks'>) => ({
  cart,
  tracks,
  page: { offset: 0, limit: 500, total: tracks.length },
  meta: {},
})
