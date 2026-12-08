import { Router } from 'express'
import fomoplayerShared = require('fomoplayer_shared')
import { getStoreDetails, modules } from './store-modules'
import { ensureAuthenticated } from '../shared/auth'

const logger = fomoplayerShared.logger(__filename)
const router = Router()

router.get('/', async ({ query: { store: stores } }, res) => {
  res.send(await getStoreDetails(stores as string[] | undefined))
})

Object.entries(modules).forEach(([name, module]) => {
  logger.info(`Initiating routes for ${name}`)
  router.use(`/${name}`, ensureAuthenticated, module.router)
})

export { router }
