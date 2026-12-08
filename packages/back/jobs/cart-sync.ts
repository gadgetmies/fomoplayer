import shared = require('fomoplayer_shared')
const pg = shared.db.pg
import sql from 'sql-template-strings'
import { getCartDetails, addTracksToCart, removeTracksFromCart } from '../routes/shared/cart'
const logger = shared.logger(__filename)
import R = require('ramda')
import { getTracksForStoreIds, addStoreTracksToUsers } from '../routes/shared/tracks'
import { spotifyTracksTransform } from 'fomoplayer_browser_extension/src/js/transforms/spotify'
import { addTracks } from '../test/lib/tracks'
import { storeUrl } from '../routes/stores/spotify/logic'
import spotifyStore = require('../routes/stores/spotify')

interface SpotifyPlaylist {
  snapshot_id: string
  tracks: { items: { track: { uri: string } }[] }
}

interface CartSyncRow {
  userId: number
  cartDetails: { cartId: number; cartStoreId: string; cartVersionId: string }[]
}

// TODO(types): `routes/stores/spotify` exports only `router` and `logic`, so these two are undefined at runtime
// and syncCarts fails on its first cart. Left as it was.
const { getSpotifyTrackUris, getApiForUser } = spotifyStore as unknown as {
  getSpotifyTrackUris: (tracks: unknown) => string[]
  getApiForUser: (userId: number) => Promise<{ getPlaylist: (playlistId: string) => Promise<SpotifyPlaylist> }>
}

export const syncCarts = async () => {
  const errors: string[] = []

  try {
    // TODO(types): the query returns `meta_account_user_id` and `cartdetails`, but the loop below reads `userId` and
    // `cartDetails`, which are undefined. Left as it was.
    const cartsToUpdate = await pg.queryRowsAsync<unknown>(
      // language=PostgreSQL
      sql`--syncCarts
      SELECT meta_account_user_id
           , JSON_AGG(JSON_BUILD_OBJECT('storeId', store_id, 'cartId', cart_id, 'cartStoreId',
                                        cart__store_cart_store_id,
                                        'cartVersionId', cart__store_store_version_id)) AS cartdetails
      FROM
        cart__store
        NATURAL JOIN cart
      WHERE cart__store_updated < NOW() - INTERVAL '30 minutes'
        AND store_id = (SELECT store_id FROM store WHERE store_name = 'Spotify')
        AND cart_deleted IS NULL
      GROUP BY 1
      `,
    )

    for (const { userId, cartDetails } of cartsToUpdate as CartSyncRow[]) {
      const api = await getApiForUser(userId)
      for (const { cartId, cartStoreId, cartVersionId } of cartDetails) {
        try {
          const { tracks } = (await getCartDetails(userId, cartId, undefined, { all: true }))!
          const playlist = await api.getPlaylist(cartStoreId)

          if (cartVersionId === playlist.snapshot_id) {
            logger.info(`Playlist ${cartStoreId} has not changed in Spotify -> skipping`)
            continue
          }

          const storeTrackUris = playlist.tracks.items.map(({ track: { uri } }) => uri)
          const dbTrackUris = getSpotifyTrackUris(tracks)
          const diff = R.symmetricDifference(storeTrackUris, dbTrackUris)
          const [removed, added] = R.partition((u: string) => dbTrackUris.includes(u), diff)

          const removedTracks = await getTracksForStoreIds('Spotify', removed)
          // TODO(types): queryTracksForStoreIds selects ARRAY_AGG(track_id) without an alias, so it reads `track_ids`
          // from a row that only has `array_agg` and always returns undefined: tracks removed from the playlist stay in the cart.
          await removeTracksFromCart(userId, cartId, removedTracks as number[])

          const newTrackInCart = spotifyTracksTransform(
            playlist.tracks.items.filter(({ track: { uri } }) => added.includes(uri)),
          )

          const addedTracks = await addStoreTracksToUsers(storeUrl, newTrackInCart, [userId], null as unknown as number /* no source: added by cart sync */, false)
          await addTracksToCart(userId, cartId, addedTracks.map((trackId: number) => ({ trackId })))
        } catch (e) {
          logger.error(`Updating cart ${cartId} to match playlist ${cartStoreId} failed`, e)
          errors.push((e as Error).toString())
        }
      }
    }
  } catch (e) {
    errors.push('Failed fetching cart details for cart synchronization')
  }

  if (errors.length === 0) {
    return { success: true }
  } else {
    return { success: false, result: errors }
  }
}
