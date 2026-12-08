import fomoplayerShared = require('fomoplayer_shared')
import { Router } from 'express'
import bodyParser = require('body-parser')
import { getPreview, searchForTracksResponse, getFollowDetails } from './logic'
import { Unauthorized } from './shared/httpErrors'
import { parsePage } from './shared/request-params'
import adminRouter = require('./admin/index')
import { ensureAuthenticated } from './shared/auth'
import logRouter = require('./log/index')
import { queryGenres } from './db'
import { getEntityDetails, getEmbeddingImage } from './logic'
import { queryEntityName, searchEntitiesByName } from './shared/db/entities'
import type { EntityType } from './shared/db/entities'
import usersRouter = require('./users/index')
import apiKeysRouter = require('./users/api-keys')
import embeddingsRouter = require('./embeddings/index')
import queryRouter = require('./users/query')

const router = Router()
const logger = fomoplayerShared.logger(__filename)

// Express parses a repeated ?store=a&store=b to an array and a single ?store=a to a string; the logic functions
// have always received the parsed value unchanged.
const storesFrom = (store: unknown) => store as string[] | undefined // TODO(types): a single ?store=a arrives as a string

const ENTITY_TYPES = ['artist', 'label', 'release', 'track']

router.use(bodyParser.json())

router.get('/tracks/:id/preview.:format', async ({ params: { id, format }, query: { store: stores } }, res) => {
  // TODO(types): the route has no :offset parameter, so getPreview has always received undefined for offset
  res.redirect(await getPreview(id, storesFrom(stores), format, undefined))
})

router.get('/tracks/:id/embedding.png', async ({ params: { id } }, res) => {
  // Track ids are integers. The player also plays uploaded samples (ids like
  // "sample-17"), which have no embedding; querying with them fails in Postgres.
  if (!/^\d+$/.test(id)) {
    return res.status(404).send('Not found')
  }
  try {
    res.status(200)
    res.set('Content-Type', 'image/png')
    const found = await getEmbeddingImage(id, res)
    if (!found) {
      res.status(404).send('Not found')
      res.send()
    }
  } catch (e) {
    logger.error('Embedding image generation failed', String(e))
    res.status(500)
    res.send()
  }
})

router.get('/tracks/:id', ({ user, params: { id } }, res) => {
  const { id: userId } = user!
  // TODO
  res.send(JSON.stringify({}))
})

// Track search, in the same envelope as the user's track lists: { tracks, page, meta }. onlyNew=true leaves heard
// tracks out. Track similarity search (track:~<id>) also takes newArtistsOnly. Cart search (cart:~<uuid>) options:
// k (number of groups), newArtistsOnly, onlyNew (on unless 'false') and misses (comma-separated "Not this" track ids
// of the session).
router.get('/tracks/', async (req, res) => {
  const {
    query: { q, store: stores },
    user,
    query: options,
  } = req
  const { id: userId } = user!
  const page = parsePage(options, { defaultLimit: 100, maxLimit: 500 })
  const response = await searchForTracksResponse(q as string, {
    ...options,
    ...page,
    stores: stores as string[] | undefined,
    userId,
  })
  // The request timeout may already have answered a slow search.
  if (!req.timedout) res.send(response)
})

router.get('/artists/:id', async ({ params: { id }, query: { store: stores } }, res) => {
  // `as never`: queryEntityDetails is still JavaScript, so TypeScript infers `undefined` for its `stores` default
  res.send(await getEntityDetails('artist', id, stores as never))
})

router.get('/labels/:id', async ({ params: { id }, query: { store: stores } }, res) => {
  // `as never`: see the artist route above
  res.send(await getEntityDetails('label', id, stores as never))
})

router.get('/releases/:id', async ({ params: { id } }, res) => {
  const row = await queryEntityName('release', id)
  if (!row) return res.status(404).send({})
  res.send(row)
})

router.get('/entities/search', async ({ query: { type, q, limit } }, res) => {
  if (!ENTITY_TYPES.includes(type as string)) return res.status(400).send({ error: 'Invalid type' })
  const lim = Math.min(parseInt(limit as string, 10) || 10, 50)
  res.send(await searchEntitiesByName(type as EntityType, q as string, lim))
})

router.get('/genres', async (req, res) => {
  res.json(await queryGenres())
})

router.get('/followDetails', async ({ query: { q, store: stores } }, res) => {
  res.send(await getFollowDetails(q as string, storesFrom(stores)))
})

router.use(
  '/users/:userId',
  ({ params: { userId: paramUserId }, user }) => {
    const { id: authUserId } = user!
    if (Number(paramUserId) !== authUserId) {
      throw new Unauthorized('Unauthorized')
    }
  },
  usersRouter,
)

router.use('/log', ensureAuthenticated, logRouter)

router.use('/me/', usersRouter)
router.use('/me/api-keys', apiKeysRouter)
router.use('/embeddings', embeddingsRouter)
router.use('/me/query', queryRouter)
router.use('/admin/', adminRouter)

export = router
