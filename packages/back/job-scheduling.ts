import sql from 'sql-template-strings'
import shared = require('fomoplayer_shared')
const pg = shared.db.pg
import { Cron } from 'croner'
import fetchBeatportWatches = require('./jobs/watches/fetch-beatport-watches')
import fetchSpotifyWatches = require('./jobs/watches/fetch-spotify-watches')
import createFetchBandcampWatches = require('./jobs/watches/fetch-bandcamp-watches')
const fetchBandcampWatches = createFetchBandcampWatches({
  batchSize: 20,
  refreshInterval: '6 hours',
})
import { sendNextEmailBatch, scheduleEmail } from './services/mailer'
import { updateNotifications } from './jobs/notifications'
import { notifySampleMatches } from './jobs/sample-match-notifications'
import { updateTrackDetails } from './jobs/track_details'
import { updateDateReleasedScore, updateDatePublishedScore, updateDateAddedScore, updatePurchasedScores, updateArtistCollaborationScores, updateArtistLabelTrackCounts } from './jobs/scores'
import { findMatchingTracks } from './jobs/find-matching-tracks'
import { syncCarts } from './jobs/cart-sync'
import beatportIntegrationTest = require('./jobs/integration/beatport')
import bandcampIntegrationTest = require('./jobs/integration/bandcamp')
import checkBeatportGenres = require('./jobs/check-beatport-genres')
const logger = shared.logger(__filename)
import radiator = require('./jobs/radiator/radiator')
import { removeOldSources } from './jobs/remove-old-sources'
import { sendInvites } from './jobs/send-invites'
import refetchBandcampLabelArtists = require('./jobs/refetch-bandcamp-label-artists')
import detectBandcampArtistNameMismatches = require('./jobs/detect-bandcamp-artist-name-mismatches')
import detectArtistSplitCandidates = require('./jobs/detect-artist-split-candidates')
import { findDuplicates } from './jobs/find-duplicates'
import { renderSampleWaveforms } from './jobs/render-sample-waveforms'
import { embedNotificationAudioSamples } from './jobs/sample-embeddings'
import { prefetchPreviewAudio } from './jobs/prefetch-preview-audio'

const init = async () => {
  await pg.queryAsync(
    // language=PostgreSQL
    sql`UPDATE job_run
SET job_run_ended   = NOW(),
    job_run_success = false,
    job_run_result  = '{
      "message": "Job marked done by initialization"
    }' :: JSON
WHERE job_run_ended IS NULL
`,
  )

  await jobs.updateJobs()
}

interface ScheduledJob {
  task: Cron
  enabled: boolean
  schedule: string
}

interface JobResult {
  success: boolean
  result?: unknown
}

type JobFn = (jobRun: { id: number; name: string }) => Promise<JobResult>

let scheduled: Record<string, ScheduledJob> = {}

// Starts a cron job. Returns null for a schedule that cannot be parsed or that never fires.
const scheduleJob = (schedule: string, run: () => void | Promise<void>): Cron | null => {
  let task: Cron
  try {
    task = new Cron(schedule, run)
  } catch {
    return null
  }
  if (task.nextRun() !== null) return task
  task.stop()
  return null
}

const runJob = async (jobName: string) => {
  logger.info(`Running job ${jobName}`)

  const [{ running }] = await pg.queryRowsAsync<{ running: boolean }>(
    // language=PostgreSQL
    sql`SELECT EXISTS(SELECT 1
            FROM job_run
                     NATURAL JOIN job
            WHERE job_name = ${jobName}
              AND job_run_ended IS NULL
         ) AS running`,
  )

  if (running) {
    logger.info(`Previous run of job ${jobName} still in progress`)
    return
  }

  const [{ job_run_id }] = await pg.queryRowsAsync<{ job_run_id: number }>(
    // language=PostgreSQL
    sql`INSERT INTO job_run (job_id)
SELECT job_id
FROM job
WHERE job_name = ${jobName}
RETURNING job_run_id`,
  )

  let result: unknown
  let success: boolean
  try {
    const res = await jobs[jobName]({ id: job_run_id, name: jobName })
    result = res.result
    success = res.success
  } catch (e) {
    success = false
    result = { error: (e as Error).toString() }
    logger.error(`Job ${jobName} run failed (job_run_id: ${job_run_id}). Check job_run_result for details`)
  }

  const res = typeof result === 'object' ? result : { result }

  await pg.queryAsync(
    // language=PostgreSQL
    sql`UPDATE job_run
SET job_run_ended   = NOW(),
  job_run_success = ${success},
  job_run_result  = ${JSON.stringify(res)}
WHERE job_run_id = ${job_run_id}`,
  )

  if (!success && jobName.endsWith('IntegrationTest')) {
    // Store integration test jobs are named '<store>IntegrationTest'; alert admins by email when one fails.
    const sender = process.env.ADMIN_EMAIL_SENDER
    const recipient = process.env.ADMIN_EMAIL_RECIPIENT
    if (sender && recipient) {
      try {
        await scheduleEmail(
          sender,
          recipient,
          `URGENT! Integration test '${jobName}' failed!`,
          `The integration test job '${jobName}' failed (job_run_id: ${job_run_id}).\n\nResult: ${JSON.stringify(res)}`,
          undefined,
          'admin',
        )
      } catch (e) {
        logger.error(`Failed to queue failure notification email for ${jobName}: ${(e as Error).toString()}`)
      }
    } else {
      logger.warn(
        `Integration test '${jobName}' failed but admin email is not configured (ADMIN_EMAIL_SENDER/ADMIN_EMAIL_RECIPIENT); skipping failure notification`,
      )
    }
  }

  logger.info(`Job ${jobName} run complete`)
}

const jobs: { updateJobs: () => Promise<{ success: boolean }> } & Record<string, JobFn> = {
  updateJobs: async () => {
    logger.info('Updating job schedules')
    await pg.queryAsync(
      // language=PostgreSQL
      sql`DELETE
FROM job_run
WHERE (job_run_started < NOW() - interval '10 days' AND job_run_success = TRUE)
   OR (job_run_started < NOW() - interval '20 days' AND job_run_success = FALSE)`,
    )

    const jobSchedules = await pg.queryRowsAsync<{ name: string; schedule: string | null; enabled: boolean }>(sql`
SELECT job_name AS name, job_schedule AS schedule, job_enabled AS enabled FROM job NATURAL LEFT JOIN job_schedule
  `)

    for (const scheduledName of Object.keys(scheduled)) {
      if (!jobSchedules.find(({ name }) => name === scheduledName)) {
        logger.info(`Removing schedule of job '${scheduledName}'`)
        scheduled[scheduledName].task.stop()
        delete scheduled[scheduledName]
      }
    }

    for (const { name, schedule, enabled } of jobSchedules) {
      if (scheduled[name]) {
        if (scheduled[name].schedule === schedule && scheduled[name].enabled === enabled) {
          continue
        } else {
          logger.info(`Updating schedule of job '${name}' to ${schedule}`)
          // Drop the entry too, or a disabled job would be "updated" (and stopped
          // again) on every reload.
          scheduled[name].task.stop()
          delete scheduled[name]
        }
      } else {
        logger.info(`Scheduling new job '${name}' with schedule '${schedule}'`)
      }

      if (schedule === null || !enabled) {
        logger.info(`Canceling job '${name}' because it is disabled or has no schedule`)
        continue
      }

      const task = scheduleJob(schedule, () => {
        if (process.env.DISABLE_JOBS) {
          logger.info(`Skipping job ${name} because jobs are disabled`)
          return
        }
        return runJob(name)
      })

      // Leave a job with an unusable schedule out rather than storing a null task
      // that would break the next reload.
      if (!task) {
        logger.error(`Not scheduling job '${name}': schedule '${schedule}' is invalid or never fires`)
        continue
      }

      scheduled[name] = { task, enabled, schedule }
    }

    return { success: true }
  },
  updateDateAddedScore,
  updateDateReleasedScore,
  updateDatePublishedScore,
  updatePurchasedScores,
  updateArtistCollaborationScores,
  updateArtistLabelTrackCounts,
  fetchBeatportWatches,
  fetchSpotifyWatches,
  fetchBandcampWatches,
  // The scheduler passes the job run as the first argument, where sendNextEmailBatch expects its options.
  sendNextEmailBatch: sendNextEmailBatch as unknown as JobFn,
  updateNotifications,
  notifySampleMatches,
  updateTrackDetails,
  syncCarts,
  findMatchingTracks,
  beatportIntegrationTest,
  bandcampIntegrationTest,
  checkBeatportGenres,
  // TODO(types): removeOldSources returns the query result, not `{ success }`, so the run is stored without a success value.
  removeOldSources: removeOldSources as unknown as JobFn,
  sendInvites,
  refetchBandcampLabelArtists,
  detectBandcampArtistNameMismatches,
  detectArtistSplitCandidates,
  findDuplicates,
  renderSampleWaveforms,
  embedNotificationAudioSamples,
  prefetchPreviewAudio,
  ...radiator,
}

// Cancel every scheduled job so a process (such as a test run) can exit.
const cancelAll = () => {
  for (const name of Object.keys(scheduled)) {
    scheduled[name].task.stop()
    delete scheduled[name]
  }
}

const updateJobs = jobs.updateJobs
const getScheduled = () => scheduled

export { init, runJob, updateJobs, getScheduled, cancelAll }
