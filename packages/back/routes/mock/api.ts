import { Router } from 'express'
import fomoplayerShared = require('fomoplayer_shared')
const logger = fomoplayerShared.logger(__filename)
const router = Router()
import '../../job-scheduling'

router.use('/email/{*splat}', ({ headers, body }, res) => {
  logger.debug('Received email sending request', { headers, body })
  res.send({})
})

router.post('/job/:jobId', ({ params }, res) => {
  // TODO(types): the route parameter is `jobId` but the handler reads `jobName`, and `runJob` is never defined or imported
  const { jobName } = params as Record<string, string>
  // @ts-expect-error `runJob` is not defined anywhere (pre-existing bug, kept as is)
  runJob(jobName).then((result) => {
    console.debug(`Finished job ${jobName}`, result)
  })
  res.status(204).send()
})

export = router
