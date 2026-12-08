import { Router } from 'express'
import fomoplayerShared = require('fomoplayer_shared')
const logger = fomoplayerShared.logger(__filename)

const router = Router()

const ALLOWED_LEVELS = ['error', 'warn', 'info', 'debug', 'verbose', 'silly'] as const

router.post('/:level', ({ params: { level }, body }, res) => {
  if (!(ALLOWED_LEVELS as readonly string[]).includes(level)) return res.status(400).end()
  logger[level as (typeof ALLOWED_LEVELS)[number]](`UI:${level}`, body)
  res.status(204).send()
})

export = router
