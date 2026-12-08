import {
  queryUserCartDetails,
  queryUserCartDetailsWithTracks,
  deleteCart,
  insertCart,
  queryCartDetails,
  updateCartProperties,
  insertTracksToCart,
  deleteTracksFromCart,
  queryCartOwner,
  insertCartStoreDetails,
  deleteCartStoreDetails,
  queryCartStoreDetails,
  queryCartTrackIds,
  queryCartReviewCounts,
  updateCartIsInReview,
  updateCartTrackReviewState,
  queryCartTracksInReviewState,
  restoreTracksToCart,
  REVIEW_STATES,
} from './db/cart.js'
import type { TracksFilter } from './db/cart'
import BPromise = require('bluebird')
import shared = require('fomoplayer_shared')
const pg = shared.db.pg
import R = require('ramda')
import sql from 'sql-template-strings'
import { NotFound, Forbidden, BadRequest } from './httpErrors'
import {
  addTracksToSyncedCart,
  removeTracksFromSyncedCart,
  createCart as createSpotifyCart,
  storeName as spotifyStoreName,
} from './spotify'
import { getTrackDetails, addStoreTracksToUsers } from './tracks'
import { updateCartStoreVersionId, deleteUserCartStoreDetails } from './db/cart'
import { getStoreModuleForPlaylistByUrl } from './stores'
const logger = shared.logger(__filename)

// One operation of a cart update: add or remove a track.
export interface CartOperation {
  op: 'add' | 'remove'
  trackId: number
  addedAt?: string
}

// Paging of a cart's tracks in the API (`offset`, `limit`).
export const CART_TRACKS_PAGE = { defaultLimit: 200, maxLimit: 500 }

export const getUserCarts = queryUserCartDetails
export const getUserCartsWithTracks = queryUserCartDetailsWithTracks
export const createCart = insertCart
export const removeCart = async (userId: number, cartId: number | string) => {
  await verifyCartOwnership(userId, cartId)
  await deleteCart(cartId)
}

export const updateCartDetails = async (
  userId: number,
  cartId: number | string,
  properties: { name?: string | null; isPublic?: boolean | null },
) => {
  await verifyCartOwnership(userId, cartId)
  const { name, isPublic } = properties
  await BPromise.using(pg.getTransaction(), async (tx) => {
    if (name !== undefined || isPublic !== undefined) {
      try {
        await updateCartProperties(tx, cartId, { name, isPublic })
      } catch (e: any) {
        const error = `Updating cart properties failed, error: ${e.toString()}`
        logger.error(error)
        throw new Error(error)
      }
    } else {
      const message = `Missing cart details (name, isPublic), provided: ${JSON.stringify(properties, null, 2)}`
      logger.error(message)
      throw new Error(message)
    }
  }).catch((e: any) => {
    logger.error(`Updating cart details failed: ${e.toString()}`)
    throw new Error('Updating cart details failed')
  })
}

const getCartStoreDetails = async (cartId: number | string, storeName: string) => {
  const cartStoreDetails = await queryCartStoreDetails(cartId)
  return cartStoreDetails.find(({ storeName: cartStoreName }) => cartStoreName === storeName)
}

// Adds tracks to the cart's Spotify playlist when the cart is synced to one. Runs after the response.
const syncAddedTracks = (userId: number, cartId: number | string, trackIds: number[]) =>
  setImmediate(async () => {
    const spotifyCartDetails = await getCartStoreDetails(cartId, spotifyStoreName)
    if (spotifyCartDetails) {
      const trackDetails = await getTrackDetails(trackIds)
      const updatedVersionId = await addTracksToSyncedCart(userId, trackDetails, spotifyCartDetails)
      if (updatedVersionId) {
        await updateCartStoreVersionId(cartId, updatedVersionId)
      }
    }
  })

// Removes tracks from the cart's Spotify playlist when the cart is synced to one.
const syncRemovedTracks = async (userId: number, cartId: number | string, trackIds: number[]) => {
  const spotifyCartDetails = await getCartStoreDetails(cartId, spotifyStoreName)
  if (spotifyCartDetails) {
    const trackDetails = await getTrackDetails(trackIds)
    const updatedVersionId = await removeTracksFromSyncedCart(userId, trackDetails, spotifyCartDetails)
    if (updatedVersionId) {
      await updateCartStoreVersionId(cartId, updatedVersionId)
    }
  }
}

export const addTracksToCart = async (
  userId: number,
  cartId: number | string,
  items: { trackId: number; addedAt?: string }[],
) => {
  await verifyCartOwnership(userId, cartId)
  await insertTracksToCart(cartId, items)
  syncAddedTracks(
    userId,
    cartId,
    items.map((i) => i.trackId),
  )
}

export const removeTracksFromCart = async (userId: number, cartId: number | string, trackIds: number[]) => {
  await verifyCartOwnership(userId, cartId)
  await deleteTracksFromCart(cartId, trackIds)
  await syncRemovedTracks(userId, cartId, trackIds)
}

export const updateCartContents = async (userId: number, cartId: number | string, operations: CartOperation[]) => {
  const tracksToBeRemoved = operations.filter((operation) => operation?.op === 'remove').map(R.prop('trackId'))
  const tracksToBeAdded = operations
    .filter((operation) => operation?.op === 'add')
    .map(({ trackId, addedAt }) => ({ trackId, addedAt }))

  if (tracksToBeRemoved.length > 0) {
    await removeTracksFromCart(userId, cartId, tracksToBeRemoved)
  }
  if (tracksToBeAdded.length > 0) {
    await addTracksToCart(userId, cartId, tracksToBeAdded)
  }
}

// Makes the cart contain exactly the given tracks. Tracks already in the cart keep their added date.
export const setCartTracks = async (userId: number, cartId: number | string, trackIds: (number | string)[]) => {
  await verifyCartOwnership(userId, cartId)
  const wanted = new Set(trackIds.map(Number))
  const existing = await queryCartTrackIds(cartId)
  const existingSet = new Set(existing)
  const removed = existing.filter((id) => !wanted.has(id))
  const added = [...wanted].filter((id) => !existingSet.has(id))
  if (removed.length > 0) await removeTracksFromCart(userId, cartId, removed)
  if (added.length > 0) await addTracksToCart(userId, cartId, added.map((trackId) => ({ trackId })))
  return { added: added.length, removed: removed.length }
}

export const updateAllCartContents = async (userId: number, operations: CartOperation[], excludePurchased = true) => {
  const tracksToBeRemoved = operations.filter((operation) => operation?.op === 'remove').map(R.prop('trackId'))
  const tracksToBeAdded = operations
    .filter((operation) => operation?.op === 'add')
    .map(({ trackId, addedAt }) => ({ trackId, addedAt }))

  const carts = await queryUserCartDetails(userId, undefined)
  for (const { id, isPurchased } of carts) {
    if (excludePurchased && isPurchased) {
      continue
    }
    await removeTracksFromCart(userId, id, tracksToBeRemoved)
    await addTracksToCart(userId, id, tracksToBeAdded)
  }
}

const verifyCartOwnership = async (userId: number, cartId: number | string) => {
  const rows = await queryCartOwner(cartId)
  if (rows.length === 0) {
    throw new NotFound(`Cart with id ${cartId} not found!`)
  } else if (rows[0].ownerUserId !== userId) {
    throw new Forbidden('Cart owner does not match the session user!')
  }
}

// A cart of the user with its review fields; `review` filters the page by review state.
export const getCartDetails = async (
  userId: number,
  cartId: number | string,
  stores?: string[] | null,
  tracksFilter?: TracksFilter,
  review: string | undefined = undefined,
) => {
  await verifyCartOwnership(userId, cartId)
  return await queryCartDetails(cartId, stores, tracksFilter, { includeReview: true, review })
}

export const setCartReview = async (userId: number, cartId: number | string, enabled: unknown) => {
  if (typeof enabled !== 'boolean') throw new BadRequest('enabled must be true or false')
  await verifyCartOwnership(userId, cartId)
  await updateCartIsInReview(cartId, enabled)
}

/**
 * Sets a cart track's review state (null for to review) and resolves to the cart's review counts within the given
 * stores, so the tabs can update without reloading the list.
 */
export const setCartTrackReviewState = async (
  userId: number,
  cartId: number | string,
  trackId: number | string,
  state: string | null,
  stores: string[] | null,
) => {
  if (state !== null && !REVIEW_STATES.includes(state)) {
    throw new BadRequest(`state must be one of ${REVIEW_STATES.join(', ')} or null`)
  }
  await verifyCartOwnership(userId, cartId)
  const updated = await updateCartTrackReviewState(cartId, Number(trackId), state)
  if (!updated) throw new NotFound(`Track ${trackId} is not in cart ${cartId}`)
  return { trackId: Number(trackId), reviewState: state, counts: await queryCartReviewCounts(cartId, stores) }
}

/**
 * Every accepted track of the cart within the given stores, newest first, with a link per store it is on (within the
 * stores): the track's page on the store, or else its release's page. `[{ trackId, links: [{ store, url }] }]`
 */
export const getAcceptedTrackLinks = async (userId: number, cartId: number | string, stores: string[] | null) => {
  await verifyCartOwnership(userId, cartId)
  const tracks = await queryCartTracksInReviewState(cartId, 'accepted', stores)
  return tracks.map(({ trackId, stores: trackStores }) => ({
    trackId,
    links: (trackStores || [])
      .filter(({ name }) => !stores || stores.includes(name.toLowerCase()))
      .map(({ name, url, release }) => ({ store: name, url: url || release?.url || null }))
      .filter(({ url }) => url),
  }))
}

const verifyOwnCart = async (userId: number, cartId: number | string | undefined) => {
  if (!Number.isInteger(Number(cartId))) throw new BadRequest(`Invalid cart id: ${cartId}`)
  await verifyCartOwnership(userId, Number(cartId))
}

/**
 * Removes every track of the cart in one review state ('accepted' or 'rejected', within the given stores) and, for
 * `move`, adds those not already there to another cart of the user, or to a new cart named `newCartName`, where they
 * start to review. One transaction; Spotify-synced carts are updated after it. Resolves to
 * `{ count, targetCart, undo }`, where `undo` is the body for undoReviewedTracks.
 */
export const modifyReviewedTracks = async (
  userId: number,
  cartId: number | string,
  state: string,
  {
    action,
    targetCartId,
    newCartName,
  }: { action?: string; targetCartId?: number; newCartName?: string } = {},
  stores: string[] | null,
) => {
  if (!REVIEW_STATES.includes(state)) throw new BadRequest(`Unknown review state: ${state}`)
  if (action !== 'remove' && action !== 'move') throw new BadRequest('action must be remove or move')
  const isNewCart = action === 'move' && targetCartId === undefined
  if (action === 'move') {
    if (isNewCart && (typeof newCartName !== 'string' || newCartName.trim() === '')) {
      throw new BadRequest('A move needs targetCartId or newCartName')
    }
    if (!isNewCart && Number(targetCartId) === Number(cartId)) {
      throw new BadRequest('The target cart must differ from the cart')
    }
  }
  await verifyCartOwnership(userId, cartId)
  if (action === 'move' && !isNewCart) await verifyOwnCart(userId, targetCartId)

  const { tracks, targetCart, addedToTarget } = await BPromise.using(pg.getTransaction(), async (tx) => {
    const tracks = (await queryCartTracksInReviewState(cartId, state, stores, tx)).map(
      ({ trackId, addedAt }) => ({ trackId, addedAt }),
    )
    const trackIds = tracks.map(({ trackId }) => trackId)
    let targetCart: { id: number; uuid: string; name: string } | null = null
    let addedToTarget: number[] = []
    if (action === 'move') {
      targetCart = isNewCart
        ? await insertCart(userId, { name: (newCartName as string).trim() }, tx)
        : (
            await tx.queryRowsAsync<{ id: number; uuid: string; name: string }>(
              // language=PostgreSQL
              sql`SELECT cart_id AS id, cart_uuid AS uuid, cart_name AS name FROM cart WHERE cart_id = ${targetCartId}`,
            )
          )[0]
      const alreadyInTarget = new Set(await queryCartTrackIds(targetCart!.id, tx))
      addedToTarget = trackIds.filter((id) => !alreadyInTarget.has(id))
      await insertTracksToCart(
        targetCart!.id,
        addedToTarget.map((trackId) => ({ trackId })),
        tx,
      )
    }
    if (trackIds.length > 0) await deleteTracksFromCart(cartId, trackIds, tx)
    return { tracks, targetCart, addedToTarget }
  })

  if (tracks.length > 0) await syncRemovedTracks(userId, cartId, tracks.map(({ trackId }) => trackId))
  if (addedToTarget.length > 0) syncAddedTracks(userId, targetCart!.id, addedToTarget)

  return {
    count: tracks.length,
    targetCart,
    undo: { sourceCartId: Number(cartId), tracks, targetCartId: targetCart?.id ?? null, addedToTarget },
  }
}

/**
 * Reverts modifyReviewedTracks: puts the tracks back into the cart with their original added date and review state,
 * and removes from the target cart only the tracks the move added. Tracks back in the cart meanwhile are left alone.
 */
export const undoReviewedTracks = async (
  userId: number,
  cartId: number | string,
  state: string,
  {
    tracks,
    targetCartId,
    addedToTarget,
  }: {
    tracks?: { trackId?: number; addedAt?: string }[]
    targetCartId?: number | null
    addedToTarget?: (number | string)[]
  } = {},
) => {
  if (!REVIEW_STATES.includes(state)) throw new BadRequest(`Unknown review state: ${state}`)
  if (!Array.isArray(tracks) || !tracks.every(({ trackId, addedAt } = {}) => Number.isInteger(trackId) && addedAt)) {
    throw new BadRequest('tracks must be a list of { trackId, addedAt }')
  }
  const removeFromTarget = targetCartId != null && Array.isArray(addedToTarget) ? addedToTarget.map(Number) : []
  await verifyCartOwnership(userId, cartId)
  if (targetCartId != null) await verifyOwnCart(userId, targetCartId)

  const restored = await BPromise.using(pg.getTransaction(), async (tx) => {
    const restored = await restoreTracksToCart(tx, cartId, tracks as { trackId: number; addedAt: string }[], state) // validated above
    if (removeFromTarget.length > 0) await deleteTracksFromCart(targetCartId as number, removeFromTarget, tx)
    return restored
  })

  if (restored.length > 0) syncAddedTracks(userId, Number(cartId), restored)
  if (removeFromTarget.length > 0) await syncRemovedTracks(userId, Number(targetCartId), removeFromTarget)
}

export { insertCartStoreDetails, deleteCartStoreDetails, deleteUserCartStoreDetails }

export const importPlaylistAsCart = async (userId: number, url: string) => {
  logger.debug(`Importing playlist as cart, user: ${userId}, url: ${url}`)
  const { module: storeModule } = await getStoreModuleForPlaylistByUrl(url)
  // TODO: Only available in Spotify for now
  const { title, tracks } = await storeModule.logic.getPlaylistDetailsWithTracks!(url)
  logger.debug(`Importing playlist as cart, user: ${userId}, url: ${url}, title: ${title}, tracks: ${tracks.length}`)
  const storedTracks = await addStoreTracksToUsers(storeModule.logic.storeUrl, tracks, [], null as unknown as number, false)
  logger.debug(
    `Importing playlist as cart, user: ${userId}, url: ${url}, title: ${title}, tracks: ${storedTracks.length}`,
  )
  const createdCart = await insertCart(userId, { name: `${storeModule.logic.storeName}: ${title}` })
  logger.debug(`Importing playlist as cart, user: ${userId}, url: ${url}, title: ${title}, cart: ${createdCart.id}`)
  await insertTracksToCart(createdCart.id, storedTracks.map((trackId) => ({ trackId })))
  return createdCart
}

export const enableCartSync = async (userId: number, cartId: number | string, storeName: string) => {
  try {
    const {
      cart: { name },
      tracks,
    } = (await queryCartDetails(cartId, [storeName.toLowerCase()], { all: true }))!
    const { id: spotifyPlaylistId, url, versionId } = await createSpotifyCart(userId, `Fomo Player: ${name}`, tracks)
    await insertCartStoreDetails(cartId, storeName, spotifyPlaylistId, url, versionId)
    // The same shape as an entry of a cart's storeDetails.
    return { id: spotifyPlaylistId, url, storeName, versionId }
  } catch (e: any) {
    logger.error(`Enabling cart sync failed for user: ${userId}, cart: ${cartId}, error: ${e.toString()}`)
    throw e
  }
}

export const removeCartSync = async (userId: number, cartId: number | string, storeName: string) => {
  await deleteCartStoreDetails(cartId, storeName)
}
