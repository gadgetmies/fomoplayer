import fomoplayerShared = require('fomoplayer_shared')
import { Router } from 'express'
import { search } from './logic'

const logger = fomoplayerShared.logger(__filename)
const router = Router()

router.get('/search', ({ query: { q, type } }, res) => {
  logger.info(`Beatport search requested`, { query: q, type })
  return search(q as string, type as string | undefined)
    .then((results) => {
      logger.info(`Beatport search succeeded`, { query: q, type, resultCount: results.length })
      res.send(results)
    })
    .catch((e) => {
      logger.error(`Beatport search failed`, { query: q, type, error: e.message, stack: e.stack })
      throw e
    })
})

export = router
