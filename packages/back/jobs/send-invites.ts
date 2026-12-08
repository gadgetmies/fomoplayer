import shared = require('fomoplayer_shared')
const pg = shared.db.pg
import sql from 'sql-template-strings'
import { scheduleEmail } from '../services/mailer'
import { renderInvite } from '../services/email-templates'
import { queryAccountCount } from '../routes/db'

const logger = shared.logger(__filename)
import config = require('../config')

const sendInviteEmail = async (email: string, inviteCode: string) => {
  const inviteUrl = `${config.frontendURL}/login/google/?invite_code=${inviteCode}`
  const { subject, contentHtml, text, category } = renderInvite({ inviteUrl })
  await scheduleEmail(process.env.INVITE_EMAIL_SENDER as string, email, subject, text, contentHtml, category)
}

export const sendInvites = async () => {
  const accountCount = await queryAccountCount()
  const availableSlots = accountCount < config.maxAccountCount ? config.maxAccountCount - accountCount : 0
  const combinedErrors: unknown[] = []

  const inviteEntries = await queryInviteEntries(availableSlots)
  for (const { email, inviteCode, waitingListId, inviteNumber } of inviteEntries) {
    try {
      await sendInviteEmail(email, inviteCode)
      await updateInviteSent(waitingListId, inviteNumber)
    } catch (e) {
      logger.error(`Failed to send invite #${inviteNumber} to ${email}: ${(e as Error).message}`)
      combinedErrors.push(e)
    }
  }

  if (combinedErrors.length !== 0) {
    await scheduleEmail(
      process.env.ADMIN_EMAIL_SENDER as string,
      process.env.ADMIN_EMAIL_RECIPIENT as string,
      'URGENT! Invite sending failed!',
      `Errors: ${JSON.stringify(combinedErrors)}`,
      undefined,
      'admin',
    )
    return { result: combinedErrors, success: false }
  }
  return { success: true }
}

interface InviteEntry {
  waitingListId: number
  email: string
  inviteCode: string
  inviteNumber: number | null
}

const queryInviteEntries = async (availableSlots: number) =>
  pg.queryRowsAsync<InviteEntry>(
    // language=PostgreSQL
    sql`-- queryInviteEntries
SELECT 
  waiting_list_id AS "waitingListId",
  waiting_list_email AS "email", 
  waiting_list_invite_code AS "inviteCode",
  CASE
    WHEN waiting_list_first_invite_sent_at IS NULL AND ${availableSlots} > 0 THEN 1
    WHEN waiting_list_first_invite_sent_at IS NOT NULL 
          AND waiting_list_second_invite_sent_at IS NULL 
          AND waiting_list_first_invite_sent_at <= NOW() - INTERVAL '1 week' THEN 2
    WHEN waiting_list_second_invite_sent_at IS NOT NULL
          AND waiting_list_third_invite_sent_at IS NULL 
          AND waiting_list_first_invite_sent_at <= NOW() - INTERVAL '1 month' THEN 3
  END AS "inviteNumber"
FROM waiting_list
WHERE waiting_list_third_invite_sent_at IS NULL
ORDER BY waiting_list_created_at ASC
LIMIT ${availableSlots}
`,
  )

const updateInviteSent = async (waitingListId: number, inviteNumber: number | null) =>
  pg.queryAsync(
    // language=PostgreSQL
    sql`-- updateInviteSent
UPDATE waiting_list
SET 
  waiting_list_first_invite_sent_at = CASE WHEN ${inviteNumber} = 1 THEN NOW() ELSE waiting_list_first_invite_sent_at END,
  waiting_list_second_invite_sent_at = CASE WHEN ${inviteNumber} = 2 THEN NOW() ELSE waiting_list_second_invite_sent_at END,
  waiting_list_third_invite_sent_at = CASE WHEN ${inviteNumber} = 3 THEN NOW() ELSE waiting_list_third_invite_sent_at END
WHERE waiting_list_id = ${waitingListId}
`,
  )
