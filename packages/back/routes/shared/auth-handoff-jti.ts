import sql from 'sql-template-strings'
import shared = require('fomoplayer_shared')

const pgrm = shared.db.pg

export const consumeHandoffJti = async (jti: string | null | undefined, expiresAt: unknown): Promise<boolean> => {
  if (!jti || !(expiresAt instanceof Date) || Number.isNaN(expiresAt.getTime())) {
    return false
  }
  const result = await pgrm.queryAsync(
    //language=PostgreSQL
    sql`INSERT INTO auth_handoff_jti (auth_handoff_jti_value, auth_handoff_jti_expires_at)
        VALUES (${jti}, ${expiresAt.toISOString()})
        ON CONFLICT (auth_handoff_jti_value) DO NOTHING`,
  )
  return result.rowCount === 1
}
