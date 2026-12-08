import fomoplayerShared = require('fomoplayer_shared')
import { Router, type Request, type Response } from 'express'
import type { UserTrackListName } from 'fomoplayer_shared/types'
import { warmCollectionMean } from '../shared/db/cart-similarity'
import { insertSource } from '../../jobs/watches/shared/db'
import { unsubscribeUrl } from '../../services/email-unsubscribe'
import type { FollowType } from './db'
import { addArtistsOnLabelsToIgnore, addArtistsToIgnore, addLabelsToIgnore, addReleasesToIgnore, addArtistFollowsWithIds, addLabelFollowsWithIds, getTracksM3u, getUserArtistFollows, getUserLabelFollows, getUserPlaylistFollows, getUserArtistIgnores, getUserArtistOnLabelIgnores, getUserLabelIgnores, getArtistFollowSuggestions, getLabelFollowSuggestions, getFollowSuggestionImages, addArtistFollowSuggestionIgnore, addLabelFollowSuggestionIgnore, removeArtistFollowSuggestionIgnore, removeLabelFollowSuggestionIgnore, removeArtistOnLabelIgnoreFromUser, removeLabelIgnoreFromUser, removeArtistIgnoreFromUser, getUserTracks, removeArtistWatchFromUser, removeLabelWatchFromUser, removePlaylistFollowFromUser, setAllHeard, setTrackHeard, getHeardStatusForStoreIds, addArtistFollows, addLabelFollows, addPlaylistFollows, getUserScoreWeights, setUserScoreWeights, updateNotifications, getNotifications, getUserSettings, setEmail, setFollowStarred, getAuthorizations, removeAuthorization, addStoreTracksToUsers } from './logic'
import { createCart, getUserCarts, getUserCartsWithTracks, removeCart, updateCartDetails, getCartDetails, updateCartContents, updateAllCartContents, setCartTracks, setCartReview, setCartTrackReviewState, getAcceptedTrackLinks, modifyReviewedTracks, undoReviewedTracks, CART_TRACKS_PAGE } from '../shared/cart'
import { parsePage, parseStores, parseDate, parseReview } from '../shared/request-params'
import { BadRequest, NotFound } from '../shared/httpErrors'
import { queryNotificationEvents, queryUnreadNotificationCount, markNotificationEventsRead, queryUserAudioSample, querySampleMatches } from '../shared/db/notification-events'
import { querySampleSimilarTracks } from '../shared/db/sample-similarity'
import { startEmbeddingAfterUpload } from '../../jobs/sample-embeddings'
import { queryDefaultCartId } from '../shared/db/cart'
import { getTrackIdMappingForStoreUrl } from '../shared/tracks'
import multer = require('multer')
import path = require('path')
import fs = require('fs')
import os = require('os')
import { storeName as spotifyStoreName } from '../shared/spotify'
import { storeUrl as bandcampStoreUrl } from '../stores/bandcamp/logic'
import { enableCartSync, removeCartSync, importPlaylistAsCart } from '../shared/cart'
import { isAdmin } from '../shared/auth'
import { getMinioClient, getBucketName, storageObjectPath } from '../shared/minio'
import { storeSampleWaveform } from './sample-waveforms'
import { insertNotificationAudioSample, queryNotificationAudioSamples as getNotificationAudioSamples, deleteNotificationAudioSample, deleteHeardSince, USER_TRACK_LISTS } from './db'

const logger = fomoplayerShared.logger(__filename)




import { v4 as uuid } from 'uuid'


const router = Router()

// Current user's capabilities. `isAdmin` lets the client decide whether to
// surface the admin UI; the admin API is independently guarded by
// ensureIsAdmin. Deliberately does not expose the serial user id.
router.get('/', (req, res) => {
  res.send({ isAdmin: isAdmin(req) })
})

const MAX_FILE_SIZE = parseInt(process.env.NOTIFICATION_AUDIO_SAMPLE_MAX_SIZE || '10485760', 10)

const storage = multer.diskStorage({
  destination: (req: Request, file: Express.Multer.File, cb: (error: Error | null, destination: string) => void) => {
    const tmpDir = os.tmpdir()
    cb(null, tmpDir)
  },
  filename: (req: Request, file: Express.Multer.File, cb: (error: Error | null, filename: string) => void) => {
    const ext = path.extname(file.originalname)
    cb(null, `${uuid()}${ext}`)
  },
})

const fileFilter = (req: Request, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
  const allowedMimes = ['audio/wav', 'audio/wave', 'audio/x-wav', 'audio/mpeg', 'audio/mp3', 'audio/mpeg3']
  const allowedExts = ['.wav', '.mp3']
  const ext = path.extname(file.originalname).toLowerCase()
  
  if (allowedMimes.includes(file.mimetype) || allowedExts.includes(ext)) {
    cb(null, true)
  } else {
    cb(new Error('Invalid file type. Only WAV and MP3 files are allowed.'))
  }
}

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: MAX_FILE_SIZE,
  },
})

const USER_TRACKS_PAGE = { defaultLimit: 20, maxLimit: 200 }

const parseUserTrackFilters = ({ store: stores, notHeardBefore }: Request['query']) => {
  const notHeardBeforeDate = parseDate('notHeardBefore', notHeardBefore)
  return {
    stores: parseStores(stores),
    notHeardBefore: notHeardBeforeDate ? new Date(notHeardBeforeDate) : undefined,
  }
}

// The first page of each of the user's track lists: { lists: { new, heard, recentlyAdded }, meta }. `limit` is the
// page size of every list.
router.get('/tracks', async ({ user, query }, res) => {
  const { id: userId } = user!
  const { limit } = parsePage({ limit: query.limit }, USER_TRACKS_PAGE)
  const limits = Object.fromEntries(USER_TRACK_LISTS.map((list) => [list, limit])) as Record<UserTrackListName, number>
  res.json(await getUserTracks(userId, { ...parseUserTrackFilters(query), limits }))
})

// One page of one of the user's track lists: { tracks, page, meta }. Pass the notHeardBefore of the first response
// to keep the lists stable while tracks are being marked heard.
router.get(USER_TRACK_LISTS.map((list) => `/tracks/${list}`), async ({ user, path, query }, res) => {
  const { id: userId } = user!
  const list = path.split('/').pop() as UserTrackListName
  const { offset, limit } = parsePage(query, USER_TRACKS_PAGE)
  const limits = Object.fromEntries(USER_TRACK_LISTS.map((l) => [l, l === list ? limit : 0])) as Record<UserTrackListName, number>
  const offsets = Object.fromEntries(USER_TRACK_LISTS.map((l) => [l, l === list ? offset : 0])) as Record<UserTrackListName, number>
  const { lists, meta } = await getUserTracks(userId, { ...parseUserTrackFilters(query), limits, offsets })
  res.json({ ...lists[list], meta })
})

router.get('/tracks/playlist.pls', async ({ user }, res) => {
  const { id: userId } = user!
  res.send(await getTracksM3u(userId))
})

router.post('/tracks/heard-lookup', async ({ user, body }, res) => {
  const { id: userId } = user!
  const store = body?.store
  const ids = body?.ids
  if (store !== 'bandcamp') {
    return res.status(400).json({ error: "Unsupported store; expected 'bandcamp'" })
  }
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) {
    return res.status(400).json({ error: 'ids must be an array of strings' })
  }
  const lookup = await getHeardStatusForStoreIds(userId, bandcampStoreUrl, ids)
  res.json({ lookup })
})

router.post('/tracks/:id', async ({ user, params: { id }, body: { heard } }, res) => {
  const { id: userId } = user!
  const result = await setTrackHeard(id, userId, heard)
  res.json(result)
})

router.patch('/tracks/', async ({ user, body: { heard }, query: { interval } }, res) => {
  const { id: authUserId } = user!
  const result = await setAllHeard(authUserId, heard, interval as string | undefined)
  res.json(result)
})

router.delete('/tracks/heard', async ({ user, query: { since } }, res) => {
  const { id: authUserId } = user!
  if (!since) return res.status(400).json({ error: 'since query parameter is required' })
  const sinceDate = new Date(since as string)
  if (isNaN(sinceDate.getTime())) return res.status(400).json({ error: 'since must be a valid ISO timestamp' })
  await deleteHeardSince(authUserId, sinceDate)
  res.status(204).end()
})

// TODO: add genre to database?
// router.post('/ignores/genres', ({ user: { id: userId }, body: { artistId, storeId, genre } }, res) => {})

router.get('/ignores/artists-on-labels', async ({ user, query: { store: stores } }, res) => {
  const { id: authUserId } = user!
  const artistOnLabelIgnores = await getUserArtistOnLabelIgnores(authUserId, stores as string[] | undefined)
  res.send(artistOnLabelIgnores)
})

router.post('/ignores/artists-on-labels', async ({ user, body }, res) => {
  const { id: authUserId } = user!
  await addArtistsOnLabelsToIgnore(authUserId, body)
  res.status(204).send()
})

router.patch('/ignores/artists-on-labels', async ({ user, body }, res) => {
  const { id: authUserId } = user!
  await removeArtistOnLabelIgnoreFromUser(authUserId, body)
  res.status(204).send()
})

const isIdArray = (body: unknown): body is Array<number | string> =>
  Array.isArray(body) &&
  body.length > 0 &&
  body.every((id: unknown) => Number.isInteger(id) || (typeof id === 'string' && /^\d+$/.test(id)))

router.get('/ignores/labels', async ({ user, query: { store: stores } }, res) => {
  const { id: authUserId } = user!
  const labelIgnores = await getUserLabelIgnores(authUserId, stores as string[] | undefined)
  res.send(labelIgnores)
})

router.post('/ignores/labels', async ({ user, body }, res) => {
  const { id: authUserId } = user!
  if (!isIdArray(body)) return res.status(400).json({ error: 'Body must be a non-empty array of ids' })
  await addLabelsToIgnore(authUserId, body)
  res.status(204).send()
})

router.delete('/ignores/labels/:id', async ({ user, params: { id } }, res) => {
  const { id: authUserId } = user!
  await removeLabelIgnoreFromUser(authUserId, id)
  res.status(204).send()
})

router.get('/ignores/artists', async ({ user, query: { store: stores } }, res) => {
  const { id: authUserId } = user!
  const artistIgnores = await getUserArtistIgnores(authUserId, stores as string[] | undefined)
  res.send(artistIgnores)
})

router.post('/ignores/artists', async ({ user, body }, res) => {
  const { id: authUserId } = user!
  if (!isIdArray(body)) return res.status(400).json({ error: 'Body must be a non-empty array of ids' })
  await addArtistsToIgnore(authUserId, body)
  res.status(204).send()
})

router.delete('/ignores/artists/:id', async ({ user, params: { id } }, res) => {
  const { id: authUserId } = user!
  await removeArtistIgnoreFromUser(authUserId, id)
  res.status(204).send()
})

router.post('/ignores/releases', async ({ user, body }, res) => {
  const { id: authUserId } = user!
  if (!isIdArray(body)) return res.status(400).json({ error: 'Body must be a non-empty array of ids' })
  await addReleasesToIgnore(authUserId, body)
  res.status(204).send()
})

const tracksHandler =
  (type: string) =>
  async (
    {
      body: tracks,
      headers: { 'x-multi-store-player-store': storeUrl },
      user,
      query: { skipOld, return: returnShape },
    }: Request,
    res: Response,
  ) => {
    const { id: userId } = user!
    res.connection!.setTimeout(120000)
    const skipOldFlag = skipOld === 'false' ? false : true
    const addedTracks = await addStoreTracksToUsers(storeUrl as string | undefined, tracks, [userId], null, skipOldFlag, type)
    if (returnShape === 'mapping') {
      const storeTrackIds = tracks.map((t: { id?: unknown } | null) => t && t.id).filter((id: unknown) => id !== undefined && id !== null)
      const mapping = await getTrackIdMappingForStoreUrl(storeUrl as string, storeTrackIds)
      return res.status(201).send({ trackIds: addedTracks, mapping })
    }
    res.status(201).send(addedTracks)
  }

router.post('/tracks', tracksHandler('new'))
router.post('/purchased', tracksHandler('purchased'))

router.post('/follows/artists', async (req, res) => {
  const {
    user,
    body,
    headers: { 'x-multi-store-player-store': storeUrl },
  } = req
  const { id: userId } = user!
  let addedArtists

  if (req.is('application/vnd.multi-store-player.artist-ids+json')) {
    addedArtists = await addArtistFollowsWithIds(body, userId)
  } else {
    const sourceId = await insertSource({ operation: '/follows/artists', artists: body, userId, storeUrl })
    addedArtists = await addArtistFollows(storeUrl as string | undefined, body, userId, sourceId)
  }
  res.status(201).send(addedArtists)
})

router.post('/follows/labels', async (req, res) => {
  const {
    user,
    body,
    headers: { 'x-multi-store-player-store': storeUrl },
  } = req
  const { id: userId } = user!
  let addedLabels = []

  if (req.is('application/vnd.multi-store-player.label-ids+json')) {
    addedLabels = await addLabelFollowsWithIds(body, userId)
  } else {
    const sourceId = await insertSource({ operation: '/follows/labels', labels: body, userId, storeUrl })
    addedLabels = await addLabelFollows(storeUrl as string | undefined, body, userId, sourceId)
  }

  res.status(201).send(addedLabels)
})

router.get('/follows/artists', async ({ user, query: { store: stores } }, res) => {
  const { id: authUserId } = user!
  const artistFollows = await getUserArtistFollows(authUserId, stores as string[] | undefined)
  res.send(artistFollows)
})

router.delete('/follows/artists/:id', async ({ params: { id }, user }, res) => {
  const { id: authUserId } = user!
  await removeArtistWatchFromUser(authUserId, id)
  res.status(204).send()
})

router.get('/follows/labels', async ({ user, query: { store: stores } }, res) => {
  const { id: authUserId } = user!
  const labelFollows = await getUserLabelFollows(authUserId, stores as string[] | undefined)
  res.send(labelFollows)
})

router.delete('/follows/labels/:id', async ({ params: { id }, user }, res) => {
  const { id: authUserId } = user!
  await removeLabelWatchFromUser(authUserId, id)
  res.status(204).send()
})

router.get('/follows/playlists', async ({ user, query: { store: stores } }, res) => {
  const { id: authUserId } = user!
  const playlists = await getUserPlaylistFollows(authUserId, stores as string[] | undefined)
  res.send(playlists)
})

router.delete('/follows/playlists/:id', async ({ params: { id }, user }, res) => {
  const { id: authUserId } = user!
  await removePlaylistFollowFromUser(authUserId, id)
  res.status(204).send()
})

router.post('/follows/playlists', async ({ user, body }, res) => {
  const { id: userId } = user!
  const sourceId = await insertSource({ operation: '/follows/playlists' })
  const addedPlaylists = await addPlaylistFollows(body, userId, sourceId)
  res.send(addedPlaylists)
})

// Follow suggestions derived from the tracks in the user's purchased cart.
router.get('/follows/suggestions', async ({ user, query: { store: stores } }, res) => {
  const { id: authUserId } = user!
  const [artists, labels] = await Promise.all([
    getArtistFollowSuggestions(authUserId, stores as string[] | undefined),
    getLabelFollowSuggestions(authUserId, stores as string[] | undefined),
  ])
  res.send({ artists, labels })
})

// Resolve cover images for suggestions lazily so the list renders immediately
// and images backfill (entity artwork isn't stored, it comes live from stores).
router.post('/follows/suggestions/images', async ({ body: { urls } }, res) => {
  res.send(await getFollowSuggestionImages(urls))
})

// Dismiss a suggestion so it no longer appears, reducing noise in the list.
router.post('/follows/suggestions/ignores', async ({ user, body: { type, id } }, res) => {
  const { id: authUserId } = user!
  if (type === 'artist') {
    await addArtistFollowSuggestionIgnore(authUserId, id)
  } else if (type === 'label') {
    await addLabelFollowSuggestionIgnore(authUserId, id)
  } else {
    return res.status(400).send({ error: `Unknown suggestion type: ${type}` })
  }
  res.status(204).send()
})

// Undo a dismissal (also used to keep demo seeding re-run safe).
router.delete('/follows/suggestions/ignores/:type/:id', async ({ user, params: { type, id } }, res) => {
  const { id: authUserId } = user!
  if (type === 'artist') {
    await removeArtistFollowSuggestionIgnore(authUserId, id)
  } else if (type === 'label') {
    await removeLabelFollowSuggestionIgnore(authUserId, id)
  } else {
    return res.status(400).send({ error: `Unknown suggestion type: ${type}` })
  }
  res.status(204).send()
})

router.put('/follows/:type/:id', async ({ user, params: { id, type }, body: { starred } }, res) => {
  const { id: userId } = user!
  await setFollowStarred(userId, type as FollowType, id, starred)
  res.status(204).send()
})

router.get('/carts', async ({ user, query: { store: stores } }, res) => {
  const { id: userId } = user!
  // Ready for a "Find similar" on one of the carts.
  warmCollectionMean(userId)
  res.send(await getUserCarts(userId, stores as string[] | undefined))
})

router.post('/carts', async ({ user, body }, res) => {
  const { id: userId } = user!
  let createdCart
  const url = body.url
  if (body.name) {
    createdCart = await createCart(userId, body)
  } else {
    if (url) {
      try {
        createdCart = await importPlaylistAsCart(userId, url)
      } catch (e) {
        logger.error(`Failed to import playlist from url: ${url}`, e)
        return res.status(500).send({ error: `Failed to import playlist from url: ${url}` })
      }
    } else {
      throw new Error('Either name or url must be provided!')
    }
  }
  res.send(createdCart)
})

router.get(
  '/carts/:id',
  async ({
    user,
    params: { id: cartId },
    query,
  }, res) => {
    const { id: userId } = user!
    const page = parsePage(query, CART_TRACKS_PAGE)
    let resolvedId: string | number = cartId
    if (cartId === 'default') {
      resolvedId = await queryDefaultCartId(userId)
      if (!resolvedId) return res.status(404).send()
    }
    const filter = { since: parseDate('since', query.since), ...page }
    res.send(await getCartDetails(userId, resolvedId, parseStores(query.store), filter, parseReview(query.review)))
  },
)

// Turns the cart's review on or off: `{ enabled: true | false }`.
router.put('/carts/:id/review', async ({ user, params: { id: cartId }, body }, res) => {
  const { id: userId } = user!
  await setCartReview(userId, cartId, body?.enabled)
  res.status(204).send()
})

// Sets a cart track's review state: `{ state: 'accepted' | 'rejected' | null }`. Answers with the cart's review counts
// within the `store` query.
router.put(
  '/carts/:id/tracks/:trackId/review',
  async ({ user, params: { id: cartId, trackId }, body, query }, res) => {
    const { id: userId } = user!
    if (!/^\d+$/.test(trackId)) throw new BadRequest('trackId must be a positive integer')
    if (!body || !('state' in body)) throw new BadRequest('state is required')
    res.send(await setCartTrackReviewState(userId, cartId, Number(trackId), body.state, parseStores(query.store)))
  },
)

// Every accepted track of the cart within the `store` query, with its store links.
router.get('/carts/:id/accepted', async ({ user, params: { id: cartId }, query }, res) => {
  const { id: userId } = user!
  res.send(await getAcceptedTrackLinks(userId, cartId, parseStores(query.store)))
})

// Removes the cart's accepted or rejected tracks within the `store` query, or moves them to another cart:
// `{ action: 'remove' }`, `{ action: 'move', targetCartId }` or `{ action: 'move', newCartName }`.
for (const state of ['accepted', 'rejected']) {
  router.post(`/carts/:id/${state}`, async ({ user, params: { id: cartId }, body, query }, res) => {
    const { id: userId } = user!
    res.send(await modifyReviewedTracks(userId, cartId, state, body, parseStores(query.store)))
  })

  // Reverts a removal or move; the body is the `undo` object the removal or move answered with.
  router.post(`/carts/:id/${state}/undo`, async ({ user, params: { id: cartId }, body }, res) => {
    const { id: userId } = user!
    await undoReviewedTracks(userId, cartId, state, body)
    res.status(204).send()
  })
}

router.delete('/carts/:id', async ({ user, params: { id } }, res) => {
  const { id: userId } = user!
  await removeCart(userId, id)
  res.status(204).send()
})

router.post('/carts/:id', async ({ user, params: { id }, body }, res) => {
  const { id: userId } = user!
  await updateCartDetails(userId, id, body)
  res.status(204).send()
})

router.patch('/carts/:id/tracks', async ({ user, params: { id: cartId }, body: operations }, res) => {
  const { id: userId } = user!
  try {
    await updateCartContents(userId, cartId, operations)
    return res.send(await getCartDetails(userId, cartId))
  } catch (e) {
    const message = `Failed to update cart contents for cart: ${cartId}`
    logger.error(message, e)
    return res.status(500).send(message)
  }
})

// Replaces the cart's tracks with the given track ids (the body is an array of ids). Tracks already in the cart keep
// their added date; the response tells how many tracks were added and removed.
router.put('/carts/:id/tracks', async ({ user, params: { id: cartId }, body: trackIds }, res) => {
  const { id: userId } = user!
  if (!Array.isArray(trackIds) || !trackIds.every((id) => Number.isInteger(Number(id)))) {
    throw new BadRequest('The body must be an array of track ids')
  }
  res.send(await setCartTracks(userId, cartId, trackIds))
})

router.patch('/carts', async ({ user, body: operations }, res) => {
  const { id: userId } = user!
  try {
    await updateAllCartContents(userId, operations)
  } catch (e) {
    logger.error('Failed to update all cart contents', e)
    return res.status(500).send('Failed to update all cart contents')
  }
  res.status(204).send()
})

router.get('/score-weights', async ({ user }, res) => {
  const { id: userId } = user!
  res.send(await getUserScoreWeights(userId))
})

router.post('/score-weights', async ({ user, body: weights }, res) => {
  const { id: userId } = user!
  await setUserScoreWeights(userId, weights)
  res.status(204).send()
})

router.get('/notifications', async ({ user, query: { store: stores } }, res) => {
  const { id: userId } = user!
  res.send(await getNotifications(userId, stores as string[] | undefined))
})

router.patch('/notifications', async ({ user, body: requested }, res) => {
  const { id: userId } = user!
  const notifications = await updateNotifications(userId, requested)
  res.send(notifications)
})

router.get('/settings', async ({ user }, res) => {
  const { id: userId } = user!
  const settings = await getUserSettings(userId)
  res.send(settings)
})

// The one-click unsubscribe URL for the logged-in user's own address. Read-only
// (mints a stateless HMAC token; no suppression happens here). Lets the app —
// and the no-login unsubscribe demo — reach the branded unsubscribe page for
// the current account without needing the signing secret.
router.get('/email/unsubscribe-url', async ({ user }, res) => {
  const { id: userId } = user!
  const { email } = await getUserSettings(userId)
  if (!email) {
    return res.status(404).send({ error: 'No email address on file' })
  }
  res.send({ url: unsubscribeUrl(email) })
})

router.post('/settings', async ({ user, body: { email } }, res) => {
  const { id: userId } = user!
  if (email !== undefined) {
    await setEmail(userId, email)
  }
  res.status(204).send()
})

router.get('/authorizations', async ({ user, query: { stores } }, res) => {
  const { id: userId } = user!
  // TODO: add stores
  res.send(await getAuthorizations(userId))
})

router.delete('/authorizations/spotify', async ({ user }, res) => {
  const { id: userId } = user!
  await removeAuthorization(userId, spotifyStoreName)
  res.status(204).send()
})

router.post(
  '/carts/:id/sync/spotify',
  async ({ user, params: { id: cartId }, body: { setSync } }, res) => {
    const { id: userId } = user!
    if (setSync) {
      res.send(await enableCartSync(userId, cartId, spotifyStoreName))
    } else {
      await removeCartSync(userId, cartId, spotifyStoreName)
      res.status(204).send()
    }
  },
)

// A positive integer query or path parameter, or `fallback` when absent. Anything else is a 400.
const parsePositiveInt = <T = undefined>(value: unknown, name: string, fallback?: T): number | T => {
  if (value === undefined || value === '') return fallback as T
  if (!/^\d+$/.test(String(value)) || Number(value) < 1) throw new BadRequest(`${name} must be a positive integer`)
  return Number(value)
}
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

router.get('/notifications/events', async ({ user, query: { limit, before } }, res) => {
  const { id: userId } = user!
  res.send(
    await queryNotificationEvents(userId, {
      limit: clamp(parsePositiveInt(limit, 'limit', 50), 1, 200),
      before: parsePositiveInt(before, 'before', null),
    }),
  )
})

router.get('/notifications/events/unread-count', async ({ user }, res) => {
  const { id: userId } = user!
  res.send({ count: await queryUnreadNotificationCount(userId) })
})

router.post('/notifications/events/read', async ({ user, body: { all, trackIds } = {} }, res) => {
  const { id: userId } = user!
  if (all !== true && !(Array.isArray(trackIds) && trackIds.every((id) => Number.isInteger(id)))) {
    throw new BadRequest('Body must be { all: true } or { trackIds: [<int>...] }')
  }
  res.send({ count: await markNotificationEventsRead(userId, { all: all === true, trackIds }) })
})

const requireUserAudioSample = async (userId: number, id: string) => {
  const sampleId = parsePositiveInt(id, 'id') as number
  const sample = await queryUserAudioSample(userId, sampleId)
  if (!sample) throw new NotFound('Audio sample not found')
  return sample
}

router.get('/notifications/audio-samples/:id/matches', async ({ user, params: { id } }, res) => {
  const { id: userId } = user!
  const sample = await requireUserAudioSample(userId, id)
  res.send(await querySampleMatches(userId, sample.id))
})

router.get(
  '/notifications/audio-samples/:id/similar',
  async ({ user, params: { id }, query: { limit } }, res) => {
    const { id: userId } = user!
    const sample = await requireUserAudioSample(userId, id)
    res.send(await querySampleSimilarTracks(userId, sample.id, clamp(parsePositiveInt(limit, 'limit', 20), 1, 100)))
  },
)

router.get('/notifications/audio-samples', async ({ user }, res) => {
  const { id: userId } = user!
  const samples = await getNotificationAudioSamples(userId)
  res.send(samples)
})

router.post(
  '/notifications/audio-samples',
  upload.single('audioFile'),
  async ({ user, file }, res) => {
    const { id: userId } = user!
    if (!file) {
      return res.status(400).send({ error: 'No file uploaded' })
    }

    const minioClient = getMinioClient()
    const bucketName = getBucketName()

    if (!minioClient || !bucketName) {
      fs.unlinkSync(file.path)
      return res.status(500).send({ error: 'File storage not configured' })
    }

    try {
      const objectKey = `notification-samples/${userId}/${uuid()}${path.extname(file.originalname)}`
      
      logger.info(`Uploading audio sample to object storage: bucket=${bucketName}, objectKey=${objectKey}`)

      await minioClient.fPutObject(bucketName, objectKey, file.path, {
        'Content-Type': file.mimetype,
      })

      const url = storageObjectPath(objectKey)

      const sample = await insertNotificationAudioSample(
        userId,
        bucketName,
        objectKey,
        url,
        file.size,
        file.mimetype,
        file.originalname,
      )

      // The upload succeeds without a waveform: the player then generates one from the audio itself
      let waveform: { waveformUrl: string | null; durationMs: number | null } = { waveformUrl: null, durationMs: null }
      try {
        waveform = await storeSampleWaveform({
          client: minioClient,
          bucketName,
          sampleId: sample.id,
          sampleObjectKey: objectKey,
          audio: await fs.promises.readFile(file.path),
        })
      } catch (e) {
        logger.warn('Could not render the waveform of an audio sample', {
          error: (e as Error).message,
          sampleId: sample.id,
          fileType: file.mimetype,
        })
      }

      fs.unlinkSync(file.path)

      res.status(201).send({ ...sample, url, waveformUrl: waveform.waveformUrl, durationMs: waveform.durationMs })
      startEmbeddingAfterUpload()
    } catch (e) {
      const error = e as Error & { code?: string }
      logger.error('Error uploading audio sample', {
        error: error.message,
        stack: error.stack,
        bucket: bucketName,
        code: error.code,
      })
      if (fs.existsSync(file.path)) {
        fs.unlinkSync(file.path)
      }
      const errorMessage = error.message || 'Failed to upload audio sample'
      res.status(500).send({ error: errorMessage })
    }
  },
)

router.delete('/notifications/audio-samples/:id', async ({ user, params: { id } }, res) => {
  const { id: userId } = user!
  const minioClient = getMinioClient()
  const bucketName = getBucketName()

  try {
    const samples = await getNotificationAudioSamples(userId)
    const sample = samples.find((s) => s.id === parseInt(id, 10))

    if (!sample) {
      return res.status(404).send({ error: 'Audio sample not found' })
    }

    if (minioClient && bucketName && sample.objectKey) {
      try {
        await minioClient.removeObject(bucketName, sample.objectKey)
        if (sample.waveformObjectKey) await minioClient.removeObject(bucketName, sample.waveformObjectKey)
      } catch (error) {
        logger.warn('Error deleting file from MinIO', error)
      }
    }

    await deleteNotificationAudioSample(userId, parseInt(id, 10))
    res.status(204).send()
  } catch (error) {
    logger.error('Error deleting audio sample', error)
    res.status(500).send({ error: 'Failed to delete audio sample' })
  }
})

export = router
