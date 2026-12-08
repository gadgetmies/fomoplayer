import shared = require('fomoplayer_shared')
const pg = shared.db.pg
import sql from 'sql-template-strings'
import R = require('ramda')
import { getTracksWithIds } from '../routes/users/db'
import { scheduleEmail } from '../services/mailer'
import { renderSampleMatchNotification } from '../services/email-templates'
import type { TrackDetails } from 'fomoplayer_shared/types'
import config = require('../config')
const { frontendURL } = config

const logger = shared.logger(__filename)

// Tracks listed per sample in the email; the button opens the sample in the Notifications page's Samples tab.
const MAX_TRACKS_PER_SAMPLE = 10

const formatTrack = ({ artists, title, version }: { artists: { name: string }[]; title: string; version?: string | null }) =>
  `${artists.map(({ name }) => name).join(', ')} - ${title}${version ? ` (${version})` : ''}`

// Email each user about fingerprint matches recorded since the last run, then
// stamp the notified rows so the next run skips them. Matches of users without
// a verified email stay pending until they verify.
interface PendingMatch {
  userId: number
  email: string
  sampleId: number
  filename: string | null
  previewId: number
  trackId: number
}

export const notifySampleMatches = async () => {
  const pending = await getPendingMatches()
  const errors: string[] = []

  for (const userMatches of R.values(R.groupBy((match: PendingMatch) => String(match.userId), pending)) as PendingMatch[][]) {
    const { userId, email } = userMatches[0]
    try {
      const trackDetails = (await getTracksWithIds(R.uniq(userMatches.map((match) => match.trackId)))) as TrackDetails[]
      const trackById = R.indexBy(({ track_id }: TrackDetails) => String(track_id), trackDetails)

      const samples = (
        R.values(R.groupBy((match: PendingMatch) => String(match.sampleId), userMatches)) as PendingMatch[][]
      ).map((sampleMatches) => {
        const { sampleId, filename } = sampleMatches[0]
        const tracks = R.uniq(sampleMatches.map(({ trackId }) => String(trackId)))
          .map((trackId) => trackById[trackId])
          .filter(Boolean)
          .slice(0, MAX_TRACKS_PER_SAMPLE)
          .map(formatTrack)
        return {
          name: filename || `Sample ${sampleId}`,
          tracks,
          sampleUrl: `${frontendURL}/notifications/samples?sample=${sampleId}`,
        }
      })

      if (samples.some(({ tracks }) => tracks.length > 0)) {
        logger.info(`Scheduling sample match notification email for user id: ${userId}`)
        const { subject, contentHtml, text, category } = renderSampleMatchNotification({
          samples: samples.filter(({ tracks }) => tracks.length > 0),
        })
        await scheduleEmail(process.env.NOTIFICATION_EMAIL_SENDER as string, email, subject, text, contentHtml, category)
      }

      await markNotified(userMatches)
    } catch (e) {
      logger.error('Failed to notify sample matches', { userId, error: (e as Error).message, stack: (e as Error).stack })
      errors.push((e as Error).toString())
    }
  }

  if (errors.length === 0) {
    return { success: true }
  } else {
    return { success: false, result: errors }
  }
}

const getPendingMatches = async () =>
  pg.queryRowsAsync<PendingMatch>(
    // language=PostgreSQL
    sql`-- getPendingSampleMatches
SELECT meta_account_user_id                    AS "userId",
       meta_account_email_address              AS email,
       user_notification_audio_sample_id       AS "sampleId",
       user_notification_audio_sample_filename AS filename,
       store__track_preview_id                 AS "previewId",
       track_id                                AS "trackId"
FROM user_notification_audio_sample_match
         NATURAL JOIN user_notification_audio_sample
         NATURAL JOIN meta_account_email
         NATURAL JOIN store__track_preview
         NATURAL JOIN store__track
WHERE user_notification_audio_sample_match_notified_at IS NULL
  AND meta_account_email_verified
ORDER BY meta_account_user_id,
         user_notification_audio_sample_id,
         user_notification_audio_sample_match_score DESC
`,
  )

const markNotified = async (matches: PendingMatch[]) =>
  pg.queryAsync(
    // language=PostgreSQL
    sql`-- markSampleMatchesNotified
UPDATE user_notification_audio_sample_match m
SET user_notification_audio_sample_match_notified_at = NOW()
FROM json_to_recordset(${JSON.stringify(
      matches.map(({ sampleId, previewId }) => ({ sample_id: String(sampleId), preview_id: String(previewId) })),
    )}::json) AS rec (sample_id TEXT, preview_id TEXT)
WHERE m.user_notification_audio_sample_id = rec.sample_id::BIGINT
  AND m.store__track_preview_id = rec.preview_id::BIGINT
  AND m.user_notification_audio_sample_match_notified_at IS NULL
`,
  )
