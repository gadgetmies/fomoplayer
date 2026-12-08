const bodyParser = require('body-parser')

const router = require('express').Router()
const { getPreview, searchForTracksResponse, getFollowDetails } = require('./logic.js')
const { Unauthorized } = require('./shared/httpErrors')
const { parsePage } = require('./shared/request-params')
const adminRouter = require('./admin/index.js')
const { ensureAuthenticated } = require('./shared/auth.js')
const logRouter = require('./log/index.js')
const { queryGenres } = require('./db')
const logger = require('fomoplayer_shared').logger(__filename)
const { getEntityDetails, getEmbeddingImage } = require('./logic')
const { queryEntityName, searchEntitiesByName } = require('./shared/db/entities')

const ENTITY_TYPES = ['artist', 'label', 'release', 'track']

router.use(bodyParser.json())

router.get('/tracks/:id/preview.:format', async ({ params: { id, format, offset }, query: { store: stores } }, res) => {
  res.redirect(await getPreview(id, stores, format, offset))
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
    logger.error('Embedding image generation failed', e.toString())
    res.status(500)
    res.send()
  }
})

router.get('/tracks/:id', ({ user: { id: userId }, params: { id } }, res) => {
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
    user: { id: userId },
    query: options,
  } = req
  const page = parsePage(options, { defaultLimit: 100, maxLimit: 500 })
  const response = await searchForTracksResponse(q, { ...options, ...page, stores, userId })
  // The request timeout may already have answered a slow search.
  if (!req.timedout) res.send(response)
})

router.get('/artists/:id', async ({ params: { id }, query: { store: stores } }, res) => {
  res.send(await getEntityDetails('artist', id, stores))
})

router.get('/labels/:id', async ({ params: { id }, query: { store: stores } }, res) => {
  res.send(await getEntityDetails('label', id, stores))
})

router.get('/releases/:id', async ({ params: { id } }, res) => {
  const row = await queryEntityName('release', id)
  if (!row) return res.status(404).send({})
  res.send(row)
})

router.get('/entities/search', async ({ query: { type, q, limit } }, res) => {
  if (!ENTITY_TYPES.includes(type)) return res.status(400).send({ error: 'Invalid type' })
  const lim = Math.min(parseInt(limit, 10) || 10, 50)
  res.send(await searchEntitiesByName(type, q, lim))
})

router.get('/genres', async (req, res) => {
  res.json(await queryGenres())
})

router.get('/followDetails', async ({ query: { q, store: stores } }, res) => {
  res.send(await getFollowDetails(q, stores))
})

const usersRouter = require('./users/index.js')
router.use(
  '/users/:userId',
  ({ params: { userId: paramUserId }, user: { id: authUserId } }) => {
    if (Number(paramUserId) !== authUserId) {
      throw new Unauthorized('Unauthorized')
    }
  },
  usersRouter,
)

router.use('/log', ensureAuthenticated, logRouter)

router.use('/me/', usersRouter)
router.use('/me/api-keys', require('./users/api-keys.js'))
router.use('/embeddings', require('./embeddings/index.js'))
router.use('/me/query', require('./users/query.js'))
router.use('/admin/', adminRouter)

module.exports = router
