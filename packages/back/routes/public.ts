import fomoplayerShared = require('fomoplayer_shared')
import fs = require('fs')
import path = require('path')
import express from 'express'
import bodyParser from 'body-parser'
import defaultConfig = require('../config')
import { verifyEmail, getCartDetails } from './logic'
import { parsePage, parseStores, parseDate, parseReview } from './shared/request-params'
import { CART_TRACKS_PAGE } from './shared/cart'
import { warmCartSearch } from './shared/cart-similarity'
import {
  queryAccountCount as defaultQueryAccountCount,
  addEmailToWaitingList as defaultAddEmailToWaitingList,
} from './db'

const logger = fomoplayerShared.logger(__filename)

const createPublicRouter = ({
  config = defaultConfig,
  queryAccountCount = defaultQueryAccountCount,
  addEmailToWaitingList = defaultAddEmailToWaitingList,
}: {
  config?: typeof defaultConfig
  queryAccountCount?: typeof defaultQueryAccountCount
  addEmailToWaitingList?: typeof defaultAddEmailToWaitingList
} = {}) => {
  const router = express.Router()
  router.use(bodyParser.json())

  router.get(
    '/carts/:uuid',
    async ({ params: { uuid }, user, query: { since, offset, limit, store: stores, review } }, res) => {
      const page = parsePage({ offset, limit }, CART_TRACKS_PAGE)
      const filter = { since: parseDate('since', since), ...page }
      const cart = await getCartDetails(uuid, user?.id, parseStores(stores), filter, parseReview(review))
      if (cart === null) {
        return res.status(404).send()
      }
      // Opening the cart (its first page) gets "Find similar" on it ready.
      if (user?.id !== undefined && page.offset === 0) warmCartSearch(user.id, uuid, { stores: parseStores(stores) })
      res.send(cart)
    },
  )

  const storesModule: typeof import('./stores/index') = require('./stores/index')
  router.use('/stores', storesModule.router)

  const replaceAppUrl = (html: string) => html.replace(/APP_URL/g, String(config.frontendURL))
  const emailVerificationSuccessPage = replaceAppUrl(
    fs.readFileSync(path.resolve(__dirname, 'static/email_verification_success.html'), { encoding: 'utf8' }),
  )
  const emailVerificationFailPage = replaceAppUrl(
    fs.readFileSync(path.resolve(__dirname, 'static/email_verification_fail.html'), { encoding: 'utf8' }),
  )
  router.get('/verify-email/:verificationCode', async ({ params: { verificationCode } }, res) => {
    try {
      await verifyEmail(verificationCode)
      res.send(emailVerificationSuccessPage)
    } catch (e) {
      logger.error('Email verification failed', e)
      res.send(emailVerificationFailPage)
    }
  })

  router.get('/health', (_, res) => res.json({ status: 'ok' }))

  // Sentry instrumentation smoke test. Triggers a synthetic error so the
  // operator can verify a real event reaches Sentry tagged `runtime: back`.
  // Gated by SENTRY_TEST_TOKEN so it's safe to leave deployed.
  router.get('/debug/sentry-test', (req, res) => {
    const token = process.env.SENTRY_TEST_TOKEN
    if (!token || req.query.token !== token) {
      return res.status(404).end()
    }
    throw new Error('sentry-test (back): synthetic error for instrumentation verification')
  })

  router.get('/sign-up-available', async (_, res) => {
    if (config.isPreviewEnv) {
      return res.send({ available: false })
    }
    const accountCount = await queryAccountCount()
    return res.send({ available: config.maxAccountCount >= accountCount })
  })

  router.post('/join-waiting-list', async ({ body: { email } }, res) => {
    await addEmailToWaitingList(email)
    res.status(204).send()
  })

  return router
}

const router = createPublicRouter()

export = Object.assign(router, { createPublicRouter })
