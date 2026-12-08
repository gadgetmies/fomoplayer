// Sentry must initialise before anything that could throw so bootstrap errors
// are captured. The init is a no-op when SENTRY_DSN is unset.
import sentry = require('./sentry')
const sentryInitResult = sentry.init()

import colorTrace = require('color-stacktrace')
colorTrace.init(Error)
import config = require('./config')
import shared = require('fomoplayer_shared')
const logger = shared.logger(__filename)

logger.info('####################################')
logger.info('####### Starting Fomo Player #######')
logger.info('####################################')
logger.info('Sentry init', sentryInitResult)

if (!config.cryptoKey || Buffer.byteLength(config.cryptoKey, 'utf8') < 16) {
  logger.error('CRYPTO_KEY must be set and at least 16 bytes — refusing to start')
  process.exit(1)
}

if (process.env.NODE_ENV !== 'production') {
  if (process.env.BEATPORT_API_REDIRECT || process.env.BEATPORT_API_MOCK) {
    shared.interceptors.beatport.init()
  }
  if (process.env.BANDCAMP_API_REDIRECT || process.env.BANDCAMP_API_MOCK) {
    shared.interceptors.bandcamp.init()
  }
}

process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://localhost/multi-store-player'
const pg = shared.db.pg

import express = require('express')
import passport = require('passport')
import session = require('express-session')
import cors = require('cors')
import connectPgSimple = require('connect-pg-simple')
const pgSession = connectPgSimple(session)
import bodyParser = require('body-parser')
import morgan = require('morgan')
import compression = require('compression')
import path = require('path')
import fs = require('fs')
import R = require('ramda')
import requestTimeout = require('./routes/shared/request-timeout')
import rateLimit from 'express-rate-limit'

import sharedAuth = require('./routes/shared/auth')
import passportSetup = require('./passport-setup')
import auth = require('./routes/auth')
import httpErrors = require('./routes/shared/httpErrors')
import errorLogging = require('./routes/shared/error-logging')
import routesLogic = require('./routes/logic')
import corsOrigin = require('./cors-origin')

// Imports are `import x = require(...)` (not `import { y } from`) so that they load in the order written: ES imports
// are hoisted above the statements before them, and this file's order matters (Sentry first, then config and the
// DATABASE_URL default before anything that opens the database).
const { createRequestTimeout } = requestTimeout
const { ensureAuthenticated } = sharedAuth
const { errorResponse } = httpErrors
const { logRequestError } = errorLogging
const { getCartDetails } = routesLogic
const { createCorsOriginValidator } = corsOrigin

const { isPreviewEnv, isProduction, sessionCookieDomain } = config
const cookieSecure = isPreviewEnv || isProduction

const app = express()
app.set('trust proxy', 1)
// Express 5 defaults to the "simple" parser; keep qs-style nested/array query parsing.
app.set('query parser', 'extended')
app.use(morgan('combined'))
app.use(compression())
app.use(
  session({
    store: new pgSession({
      pool: pg.pool as unknown as connectPgSimple.PGStoreOptions['pool'], // @types/pg versions differ
      tableName: 'meta_session',
    }),
    secret: config.sessionSecret as string,
    resave: false,
    saveUninitialized: false,
    cookie: {
      maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
      httpOnly: true,
      secure: cookieSecure,
      sameSite: isPreviewEnv ? 'none' : 'lax',
      domain: sessionCookieDomain,
    },
  }),
)

app.use(createRequestTimeout())

if (process.env.USE_RATE_LIMITER) {
  logger.debug('Enabling rate limiter')
  const limiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 100,
    standardHeaders: 'draft-7',
  })
  app.use(limiter)
}

passportSetup()
app.use(passport.initialize())
app.use(passport.session())

const corsOptions = {
  credentials: true,
  origin: createCorsOriginValidator({
    allowedOrigins: config.allowedOrigins as string[],
    allowedOriginRegexes: config.allowedOriginRegexes,
  }),
}

app.use(cors(corsOptions))
app.options('/{*splat}', cors(corsOptions)) // include before other routes

// Sentry triage webhook. Mounted BEFORE the general JSON body parser so its
// raw-body middleware can verify the HMAC signature against the exact bytes
// Sentry signed. Ship-dark via TRIAGE_ENABLED=false (default).
app.use('/api/sentry-webhook', require('./routes/sentry-webhook.js')())

app.use('/api/admin', bodyParser.json({
    limit: '20mb',
    extended: true,
    type: ['application/json', 'application/*+json'],
  } as bodyParser.OptionsJson))
// Up to 50 vectors of 1280 numbers (routes/embeddings): about 1.4 MB of JSON.
app.use('/api/embeddings', bodyParser.json({ limit: '4mb', type: ['application/json', 'application/*+json'] }))
app.use(bodyParser.json({
    limit: '1mb',
    extended: true,
    type: ['application/json', 'application/*+json'],
  } as bodyParser.OptionsJson))

// body-parser 2 leaves req.body undefined when no body was parsed; handlers destructure it.
app.use((req, res, next) => {
  if (req.body === undefined) req.body = {}
  next()
})

app.use((req, res, next) => {
  // Express 5 makes req.query a getter that re-parses on each access, so writes to it are
  // lost; pin a normalized copy instead.
  const query = { ...req.query }
  const val = query.store
  query.store = val && !Array.isArray(val) ? [val] : val
  Object.defineProperty(req, 'query', { value: query, writable: true, configurable: true, enumerable: true })
  next()
})

app.use('/api/auth', auth)

const jwtStrategies = config.internalAuthHandoffJwksUrl && config.internalAuthHandoffIssuer ? ['jwt-internal'] : []
const authenticateJwt = jwtStrategies.length > 0 ? passport.authenticate(jwtStrategies, { session: false }) : undefined

app.use('/api', require('./routes/public.js'))

// Unauthenticated redirects to presigned object storage URLs (waveforms, audio samples), replacing the public bucket.
app.use('/api/storage', require('./routes/storage.js').createStorageRouter())

// Unauthenticated, CSRF-exempt email unsubscribe endpoints (RFC 8058
// one-click POST + no-login confirm page). Mounted before the authenticated
// `/api` router below.
app.use('/api/email', require('./routes/email/index.js'))

if (process.env.NODE_ENV !== 'production') {
  app.use('/api/mock/', require('./routes/mock/index.js'))
}

interface ApiKeyAuthInfo {
  rateLimited?: boolean
  retryAfter: number
  limitPerMinute: number
  remainingMinute: number
  limitPerDay: number
  remainingDay: number
}

const authenticateApiKey = (req: express.Request, res: express.Response, next: express.NextFunction) =>
  passport.authenticate('api-key', { session: false }, (err: unknown, user: Express.User | false, info?: ApiKeyAuthInfo) => {
    if (err) return next(err)
    if (!user) {
      if (info?.rateLimited) {
        res.set('Retry-After', String(info.retryAfter))
        res.set('X-RateLimit-Limit-Minute', String(info.limitPerMinute))
        res.set('X-RateLimit-Remaining-Minute', String(info.remainingMinute))
        res.set('X-RateLimit-Limit-Day', String(info.limitPerDay))
        res.set('X-RateLimit-Remaining-Day', String(info.remainingDay))
        return res.status(429).json({ error: 'Rate limit exceeded' })
      }
      return res.status(401).json({ error: 'Invalid or revoked API key' })
    }
    req.user = user
    next()
  })(req, res, next)

app.use(
  '/api',
  (req, res, next) => {
    try {
      const auth = req.headers.authorization ?? ''
      if (auth.startsWith('Bearer fp_')) return authenticateApiKey(req, res, next)
      if (auth) {
        if (!authenticateJwt) return res.status(401).end()
        return authenticateJwt(req, res, next)
      }
      return ensureAuthenticated(req, res, next)
    } catch (e) {
      logger.error('Error authenticating request', e)
      next(e)
    }
  },
  require('./routes/index.js'),
)

app.use(express.static('public'))

const indexPath = path.resolve(__dirname, 'public/index.html')

const escapeHtmlAttribute = (value: unknown) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

interface CartOpenGraphDetails {
  name?: string
  tracks: { previews: { url?: string }[] }[]
}

type GetCartDetails = (
  uuid: string,
  userId: number | undefined,
  stores: unknown,
  tracksFilter: { offset: unknown; limit: unknown },
) => Promise<CartOpenGraphDetails | null>

app.get('/carts/:uuid', async ({ params: { uuid }, query: { limit, offset, store: stores }, user }, res, next) => {
  if (!uuid) {
    logger.error('Error during file reading', { uuid })
    return res.status(500).end()
  }

  if (!indexFile) {
    return res.status(503).send('Frontend build not available')
  }

  // The (still JavaScript) getCartDetails infers `stores` as `undefined`, so it is called through its real signature.
  const cartDetails = await (getCartDetails as unknown as GetCartDetails)(uuid, (user as { id: number } | undefined)?.id, stores, {
    offset,
    limit,
  })

  if (cartDetails === null) {
    logger.debug('Cart details not found or cart not public', { uuid })
    return res.status(404).end()
  }

  // TODO(types): getCartDetails returns `{ cart, tracks, page, meta }`, so `name` is always undefined here (the name is
  // probably `cartDetails.cart.name`). Left as it was.
  const sanitizedName = escapeHtmlAttribute(cartDetails.name)

  const cartOpenGraphDetails = cartDetails.tracks
    .map(({ previews }, index) => {
      const preview = previews.find(R.prop('url'))

      return preview
        ? `
  <meta property='music:song' content='${escapeHtmlAttribute(preview.url)}'>
  <meta property='music:song:disc' content='1'>
  <meta property='music:song:track' content='${index}'>`
        : ''
    })
    .join('\n')

  const patchedIndex = indexFile
    .replace('<title>Player</title>', `<title>Player - ${sanitizedName}</title>`)
    .replace(
      '</head>',
      `<meta property='og:type' content='music.album'>
<meta property='og:description' content='${sanitizedName} · ${cartDetails.tracks.length} songs.'>
<meta property='og:title' content='${sanitizedName}'>
${cartOpenGraphDetails}`,
    )
  return res.send(patchedIndex)
})

const indexFile = (() => {
  try {
    return fs.readFileSync(indexPath, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      logger.warn(`SPA index not found at ${indexPath}; SPA routes will respond with 503 until the front-end is built`)
      return null
    }
    throw err
  }
})()
const sendIndex = (_: express.Request, res: express.Response) => {
  if (!indexFile) {
    return res.status(503).send('Frontend build not available')
  }
  res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Length': indexFile.length })
  res.write(indexFile)
  res.end()
}

app.get('/{*splat}', sendIndex)

const handleErrors = (err: unknown, req: express.Request, res: express.Response, _: express.NextFunction) => {
  logRequestError(logger, err, {
    url: req.url,
    method: req.method,
  })

  const { code, message } = errorResponse(err)
  return res.status(code).json({
    status: 'error',
    message,
  })
}

// Sentry's Express error handler must precede our handleErrors so unhandled
// errors are reported to Sentry before we render the JSON response.
sentry.setupExpressErrorHandler(app)
app.use(handleErrors)

app.listen(config.port)
logger.info(`Listening on port: ${config.port}`)

// Loaded last, as it always was: it loads the whole job graph.
;(require('./job-scheduling') as typeof import('./job-scheduling')).init()
