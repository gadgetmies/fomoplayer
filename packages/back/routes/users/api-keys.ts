'use strict'
import { Router } from 'express'
import { listApiKeys, revokeApiKey } from '../../db/api-key'
const router = Router()

router.get('/', async ({ user }, res) => {
  const { id: userId } = user!
  res.json(await listApiKeys(userId))
})

router.delete('/:id', async ({ user, params: { id } }, res) => {
  const { id: userId } = user!
  await revokeApiKey(parseInt(id, 10), userId)
  res.status(204).end()
})

export = router
