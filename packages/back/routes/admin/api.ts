import fomoplayerShared = require('fomoplayer_shared')
import { Router, type Request, type Response } from 'express'
import { runJob, updateJobs } from '../../job-scheduling'
import { mergeTracks, getJobs, getJobRuns, setJobEnabled, getQueryResults, storeConfig, getConfigs, upsertTrackAnalysis, queryNextTracksToAnalyse, insertWaveforms, queryTracksWithoutWaveform, updateTrackDetailsForPreviewTracks, markPreviewsMissing, queryNotificationAudioSamplesWithoutEmbedding, upsertNotificationAudioSampleEmbedding, queryPreviewsWithoutFingerprint, recordPreviewFingerprinted, queryAudioSamplesWithoutFingerprint, recordAudioSampleFingerprinted, addSampleMatches, getSuspectedDuplicates, mergeDuplicate, ignoreDuplicate, getMislabeledEntities, getMislabeledEntityTracks, reassignTrack, reassignReleaseTracks, cleanupMislabeledSource, removeArtistUrl, ignoreMislabeledEntity, flagMislabeledEntity, convertArtistToLabelAndQueueRefetch, refetchBandcampLabelArtists, refetchBandcampArtistTracks, getArtistNameMismatches, ignoreArtistNameMismatch, fixArtistNameMismatch, fixBandcampArtistPageByUrl, fixArtistBandcampMismatches, getArtistSplitCandidates, ignoreArtistSplitCandidate, getArtistTracks, splitArtist, addArtistCredit, removeArtistCredit } from './db'
import { ensureIsAdmin } from '../shared/auth'
import { releaseAnalysedPreviewAudio, queryPreviewsToAnalyse } from './preview-audio'
import { getMinioClient, getBucketName } from '../shared/minio'
import config = require('../../config')
import { isDatabaseResetAllowed } from './database-reset-policy'
import { resetDatabase, databaseResetEnvironmentName } from './reset-database'

const logger = fomoplayerShared.logger(__filename)

interface AnalysisResult {
  id: number
  embeddings: number[]
  model: string
  missing?: boolean
  preview_id?: number
}
const router = Router()

router.use(ensureIsAdmin)

// Lets the admin UI decide whether to surface preview-only tools. The database
// reset is offered only in preview deployments; production never reports it.
router.get('/capabilities', (req, res) => {
  const databaseReset = isDatabaseResetAllowed(config)
  res.send({
    databaseReset,
    environmentName: databaseReset ? databaseResetEnvironmentName() : null,
  })
})

// Destructive: drops all data and rebuilds an empty schema. Hard-gated to
// preview environments regardless of the UI, requires the env name as a typed
// confirmation token, and is the authoritative check (the resetDatabase helper
// re-asserts the same policy).
router.post('/reset-database', async (req, res) => {
  if (!isDatabaseResetAllowed(config)) {
    return res.status(403).send({ error: 'Database reset is not available in this environment' })
  }
  if (req.body?.confirm !== databaseResetEnvironmentName()) {
    return res.status(400).send({ error: 'Confirmation does not match the environment name' })
  }
  // Rebuilding every migration can outlast the global 25s request timeout.
  if (typeof req.clearTimeout === 'function') req.clearTimeout()
  logger.warn(`Admin ${req.user?.id ?? 'unknown'} triggered a database reset`)
  await resetDatabase()
  res.send({ ok: true })
})
router.get('/jobs', async (req, res) => {
  res.send(await getJobs())
})

async function startJobRun(name: string, res: Response) {
  logger.info(`Starting job: ${name} `)
  await runJob(name)
  res.send('Job started')
}

router.get('/jobs/:name/runs', async ({ params: { name } }, res) => {
  res.send(await getJobRuns(name))
})

// Enables or disables a job's schedule. A disabled job is not run on its schedule but can still be run by hand.
// The store and reschedule functions are injected so tests can exercise the handler without the live scheduler.
const setJobEnabledHandler =
  (
    setEnabled: (name: string, enabled: boolean) => Promise<unknown>,
    reschedule: () => Promise<unknown>,
    log: Pick<typeof logger, 'info'> = logger,
  ) =>
  async ({ user, params: { name }, body }: Request<{ name: string }>, res: Response) => {
    const enabled = body?.enabled
    if (typeof enabled !== 'boolean') {
      return res.status(400).send({ error: 'Body must be { "enabled": true | false }' })
    }
    const job = await setEnabled(name, enabled)
    if (!job) {
      return res.status(404).send({ error: `No job named '${name}'` })
    }
    log.info(`Admin ${user?.id ?? 'unknown'} ${enabled ? 'enabled' : 'disabled'} job ${name}`)
    // Apply the change to the in-process schedule now instead of waiting for the next updateJobs run.
    await reschedule()
    res.send(job)
  }

router.put('/jobs/:name/enabled', setJobEnabledHandler(setJobEnabled, updateJobs))

router.get('/jobs/:name/run', ({ user, params: { name } }, res) => {
  const { id: userId } = user!
  return startJobRun(name, res)
})

router.post('/jobs/:name/run', ({ user, params: { name } }, res) => {
  const { id: userId } = user!
  return startJobRun(name, res)
})

router.get(
  '/merge-tracks/:trackToBeDeleted/to/:trackToKeep',
  async ({ params: { trackToBeDeleted, trackToKeep } }, res) => {
    logger.info(`Merging tracks: ${trackToBeDeleted} ${trackToKeep}`)
    await mergeTracks({ trackToBeDeleted, trackToKeep })
    res.send('OK')
  },
)

router.get('/info', async (_, res) => {
  res.send({ version: process.env.RAILWAY_GIT_COMMIT_SHA })
})

router.get('/radiator/config', async (_, res) => {
  res.send(await getConfigs())
})

router.get('/radiator', async (_, res) => {
  res.send(await getQueryResults())
})

router.post('/radiator/config', async ({ body: { name, lens, config } }, res) => {
  const storedConfig = await storeConfig({ name, lens, config })
  res.status(201).send(storedConfig)
})

// Removes the audio the prefetchPreviewAudio job stored for these previews once every analysis of them is done. A
// failure is logged and left for the job's next sweep: it must not fail the worker's request.
const releasePreviewAudio = async (previewIds: (number | undefined | null)[]) => {
  try {
    await releaseAnalysedPreviewAudio({
      client: getMinioClient(),
      bucketName: getBucketName(),
      previewIds: previewIds.filter((id): id is number => id !== undefined && id !== null),
    })
  } catch (error) {
    logger.warn('Could not release stored preview audio', { error: (error as Error).message })
  }
}

// Bandcamp stream URLs expire and are not stored. The analyser resolves them
// itself from the release page (store_track_id and release_url), throttled and
// pausing on rate limits: resolving them here would fetch Bandcamp from the
// production server, and a rate limit there suspends playback for all users.
router.get('/analyse', async ({ query }, res) => {
  // The query-string values are passed on as received, as before.
  res.send(await queryNextTracksToAnalyse(query as Parameters<typeof queryNextTracksToAnalyse>[0]))
})

router.post('/analyse', async (req, res) => {
  const body: AnalysisResult[] = req.body
  const results = []
  for (const { id, embeddings, model } of body.filter(({ missing }) => !missing)) {
    results.push(await upsertTrackAnalysis(id, model, embeddings))
  }
  await markPreviewsMissing(body.filter(({ missing }) => missing).map(({ preview_id }) => preview_id as number))
  await releasePreviewAudio(body.map(({ id, preview_id }) => preview_id ?? id))
  res.send(results)
})

router.get('/preview', async ({ query }, res) => {
  const { limit, stores, audio } = query as Record<string, string>
  res.send(await queryTracksWithoutWaveform(limit, stores.split(','), audio))
})

router.post('/waveform', async (req, res) => {
  const body: { id: number }[] = req.body
  await insertWaveforms(body)
  const tracks = await updateTrackDetailsForPreviewTracks(body)
  await releasePreviewAudio(body.map(({ id }) => id))
  return res.status(200).send(tracks)
})

router.get('/notification-audio-samples/without-embedding', async ({ query }, res) => {
  const { limit } = query as Record<string, string | undefined>
  const samples = await queryNotificationAudioSamplesWithoutEmbedding(limit ? parseInt(limit, 10) : undefined)
  res.send(samples)
})

router.post('/notification-audio-samples/embeddings', async (req, res) => {
  const body: AnalysisResult[] = req.body
  const results = []
  for (const { id, embeddings, model } of body.filter(({ missing }) => !missing)) {
    results.push(await upsertNotificationAudioSampleEmbedding(id, model, embeddings))
  }
  res.send(results)
})

// The combined analyser worker's queue: stored previews with the analyses each still needs.
router.get('/preview-analysis', async ({ query }, res) => {
  const { limit, model } = query as Record<string, string | undefined>
  const parsedLimit = Math.min(Math.max(parseInt(limit ?? '', 10) || 20, 1), 500)
  res.send(await queryPreviewsToAnalyse(parsedLimit, model || undefined))
})

router.get('/exact-match/previews/without-fingerprint', async ({ query }, res) => {
  const { limit, audio } = query as Record<string, string | undefined>
  const previews = await queryPreviewsWithoutFingerprint(limit ? parseInt(limit, 10) : undefined, audio)
  res.send(previews)
})

// Records that the analyser fingerprinted a preview or sample, and with which
// fingerprinter. The fingerprints themselves stay in the analyser's local
// fingerprint database; a body carrying them comes from an analyser that
// predates that and is refused, so it fails loudly instead of losing them.
const recordFingerprintedHandler =
  ({
    idField,
    label,
    record,
    afterRecord = async () => {},
    log = logger,
  }: {
    idField: string
    label: string
    record: (id: number, version: string) => Promise<unknown>
    afterRecord?: (id: number) => Promise<unknown>
    log?: Pick<typeof logger, 'error'>
  }) =>
  async ({ body }: Request, res: Response) => {
    const { [idField]: id, version, fingerprints } = body || {}
    if (fingerprints !== undefined) {
      return res.status(400).send({
        error: "Fingerprints are stored in the analyser's local fingerprint database; send { id, version } only",
      })
    }
    if (!Number.isInteger(Number(id)) || typeof version !== 'string' || version === '') {
      return res.status(400).send({ error: `${idField} (integer) and version (string) are required` })
    }
    try {
      await record(id, version)
      await afterRecord(id)
    } catch (error) {
      log.error(`Recording ${label} as fingerprinted failed`, {
        [idField]: id,
        error: (error as Error).message,
        stack: (error as Error).stack,
      })
      return res.status(500).send({ error: (error as Error).message })
    }
    res.send({ success: true, [idField]: id })
  }

router.post(
  '/exact-match/previews/fingerprints',
  recordFingerprintedHandler({
    idField: 'preview_id',
    label: 'preview',
    record: recordPreviewFingerprinted,
    afterRecord: (previewId) => releasePreviewAudio([previewId]),
  }),
)

router.get('/exact-match/audio-samples/without-fingerprint', async ({ query }, res) => {
  const { limit } = query as Record<string, string | undefined>
  const samples = await queryAudioSamplesWithoutFingerprint(limit ? parseInt(limit, 10) : undefined)
  res.send(samples)
})

router.post(
  '/exact-match/audio-samples/fingerprints',
  recordFingerprintedHandler({ idField: 'sample_id', label: 'audio sample', record: recordAudioSampleFingerprinted }),
)

// Matches found by the analyser's local matcher (analyser/sample_matching.py).
// Add only: stored matches are never removed (see addSampleMatches).
const addSampleMatchesHandler =
  ({
    add = addSampleMatches,
    log = logger,
  }: { add?: (...args: Parameters<typeof addSampleMatches>) => Promise<unknown>; log?: Pick<typeof logger, 'error'> } = {}) =>
  async ({ params: { sampleId }, body }: Request<{ sampleId: string }>, res: Response) => {
    const id = parseInt(sampleId, 10)
    const { matches, threshold, bucket_seconds: bucketSeconds } = body || {}
    if (
      !Number.isInteger(id) ||
      !Array.isArray(matches) ||
      typeof threshold !== 'number' ||
      typeof bucketSeconds !== 'number'
    ) {
      return res.status(400).send({ error: 'matches (array), threshold and bucket_seconds (numbers) are required' })
    }
    try {
      const found = await add(id, matches, threshold, bucketSeconds)
      if (!found) return res.status(404).send({ error: `No audio sample ${id}` })
      res.send({ success: true, sample_id: id, match_count: matches.length })
    } catch (error) {
      log.error('Adding sample matches failed', { sampleId: id, error: (error as Error).message, stack: (error as Error).stack })
      res.status(500).send({ error: (error as Error).message })
    }
  }

router.post('/exact-match/audio-samples/:sampleId/matches', addSampleMatchesHandler())

router.get('/duplicates/:type', async ({ params: { type } }, res) => {
  res.send(await getSuspectedDuplicates(type))
})

router.post('/duplicates/:type/merge', async ({ params: { type }, body: { keptId, deletedId } }, res) => {
  await mergeDuplicate(type, keptId, deletedId)
  res.send('OK')
})

router.post('/duplicates/:type/ignore', async ({ params: { type }, body: { id1, id2 } }, res) => {
  await ignoreDuplicate(type, id1, id2)
  res.send('OK')
})

router.get('/mislabeled/:type', async ({ params: { type } }, res) => {
  res.send(await getMislabeledEntities(type))
})

router.get('/mislabeled/:type/:id/tracks', async ({ params: { type, id } }, res) => {
  res.send(await getMislabeledEntityTracks(type, id))
})

router.post('/mislabeled/reassign', async ({ body }, res) => {
  await reassignTrack(body)
  res.send({ ok: true })
})

router.post('/mislabeled/reassign-release', async ({ body }, res) => {
  res.send(await reassignReleaseTracks(body))
})

router.post('/mislabeled/:type/:id/cleanup', async ({ params: { type, id } }, res) => {
  res.send(await cleanupMislabeledSource(type, id))
})

router.post('/mislabeled/:type/:id/ignore', async ({ params: { type, id } }, res) => {
  await ignoreMislabeledEntity(type, id)
  res.send({ ok: true })
})

router.post('/mislabeled/:type/:id/flag', async ({ params: { type, id } }, res) => {
  await flagMislabeledEntity(type, id)
  res.send({ ok: true })
})

router.post('/mislabeled/artist/:id/convert-to-label', async ({ params: { id } }, res) => {
  res.send(await convertArtistToLabelAndQueueRefetch(id))
})

router.post('/mislabeled/artist/:id/remove-url', async ({ params: { id } }, res) => {
  res.send(await removeArtistUrl(id))
})

router.post('/labels/:id/refetch-bandcamp-artists', async ({ params: { id } }, res) => {
  await refetchBandcampLabelArtists(id)
  res.send({ ok: true })
})

router.post('/artists/:id/refetch-bandcamp-tracks', async ({ params: { id } }, res) => {
  await refetchBandcampArtistTracks(id)
  res.send({ ok: true })
})

router.get('/bandcamp/artist-name-mismatches', async (req, res) => {
  res.send(await getArtistNameMismatches())
})

router.post('/bandcamp/artist-name-mismatches/:storeArtistId/fix', async ({ params: { storeArtistId } }, res) => {
  res.send(await fixArtistNameMismatch(storeArtistId))
})

router.post('/bandcamp/artist-name-mismatches/:storeArtistId/ignore', async ({ params: { storeArtistId } }, res) => {
  await ignoreArtistNameMismatch(storeArtistId)
  res.send({ ok: true })
})

router.post('/bandcamp/fix-artist-page', async ({ body: { url } }, res) => {
  res.send(await fixBandcampArtistPageByUrl(url))
})

router.post('/artists/:id/fix-bandcamp-mismatches', async ({ params: { id } }, res) => {
  res.send(await fixArtistBandcampMismatches(id))
})

router.get('/artist-split-candidates', async (_, res) => {
  res.send(await getArtistSplitCandidates())
})

router.get('/artists/:id/tracks', async ({ params: { id } }, res) => {
  res.send(await getArtistTracks(id))
})

router.post('/artist-split-candidates/:id/ignore', async ({ params: { id } }, res) => {
  await ignoreArtistSplitCandidate(id)
  res.send({ ok: true })
})

router.post('/artists/:id/split', async ({ params: { id }, body: { targets } }, res) => {
  res.send(await splitArtist(id, targets))
})

router.post('/tracks/:trackId/credits/add', async ({ params: { trackId }, body: { artistId, name, role } }, res) => {
  res.send(await addArtistCredit(trackId, { artistId, name }, role))
})

router.post('/tracks/:trackId/credits/remove', async ({ params: { trackId }, body: { artistId, role } }, res) => {
  res.send(await removeArtistCredit(trackId, artistId, role))
})

// The handler factories are attached to the router so the tests can reach them.
export = Object.assign(router, { recordFingerprintedHandler, addSampleMatchesHandler, setJobEnabledHandler })
