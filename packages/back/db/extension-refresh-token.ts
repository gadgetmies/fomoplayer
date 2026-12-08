'use strict'
import crypto = require('crypto')
import sql from 'sql-template-strings'
import shared = require('fomoplayer_shared')
const pg = shared.db.pg
import config = require('../config')

interface InsertRowArgs {
  tokenHash: string
  userId: number | string
  extensionId: string
  chainId: string
  ttlSeconds: number
}

export interface RefreshTokenRow {
  id: number
  user_id: number
  extension_id: string
  chain_id: string
  replaced_by: number | null
  expires_at: Date
  revoked_at: Date | null
}

const hashRefreshToken = (rawToken: string) =>
  crypto.createHmac('sha256', config.cryptoKey as string).update(rawToken).digest('hex')

const insertRow = ({ tokenHash, userId, extensionId, chainId, ttlSeconds }: InsertRowArgs) =>
  pg.queryRowsAsync<{ extension_refresh_token_id: number; extension_refresh_token_chain_id: string }>(sql`
    INSERT INTO extension_refresh_token (
      extension_refresh_token_hash,
      meta_account_user_id,
      extension_refresh_token_extension_id,
      extension_refresh_token_chain_id,
      extension_refresh_token_expires_at
    ) VALUES (
      ${tokenHash},
      ${userId},
      ${extensionId},
      ${chainId},
      NOW() + (${ttlSeconds}::int * INTERVAL '1 second')
    )
    RETURNING extension_refresh_token_id, extension_refresh_token_chain_id
  `)

export const createRefreshToken = async ({
  userId,
  extensionId,
  rawToken,
  ttlSeconds,
}: {
  userId: number | string
  extensionId: string
  rawToken: string
  ttlSeconds: number
}) => {
  const chainId = crypto.randomUUID()
  const rows = await insertRow({
    tokenHash: hashRefreshToken(rawToken),
    userId,
    extensionId,
    chainId,
    ttlSeconds,
  })
  return { id: rows[0].extension_refresh_token_id, chainId }
}

export const findRefreshToken = async (rawToken: string) => {
  const rows = await pg.queryRowsAsync<RefreshTokenRow>(sql`
    SELECT
      extension_refresh_token_id          AS id,
      meta_account_user_id                AS user_id,
      extension_refresh_token_extension_id AS extension_id,
      extension_refresh_token_chain_id    AS chain_id,
      extension_refresh_token_replaced_by AS replaced_by,
      extension_refresh_token_expires_at  AS expires_at,
      extension_refresh_token_revoked_at  AS revoked_at
    FROM extension_refresh_token
    WHERE extension_refresh_token_hash = ${hashRefreshToken(rawToken)}
  `)
  return rows[0] ?? null
}

export const rotateRefreshToken = async ({
  oldRowId,
  userId,
  extensionId,
  chainId,
  newRawToken,
  ttlSeconds,
}: {
  oldRowId: number
  userId: number
  extensionId: string
  chainId: string
  newRawToken: string
  ttlSeconds: number
}) => {
  const inserted = await insertRow({
    tokenHash: hashRefreshToken(newRawToken),
    userId,
    extensionId,
    chainId,
    ttlSeconds,
  })
  const newId = inserted[0].extension_refresh_token_id
  await pg.queryAsync(sql`
    UPDATE extension_refresh_token
    SET extension_refresh_token_replaced_by = ${newId},
        extension_refresh_token_last_used_at = NOW()
    WHERE extension_refresh_token_id = ${oldRowId}
  `)
  return { id: newId }
}

export const revokeRefreshTokenByRaw = async (rawToken: string) =>
  pg.queryAsync(sql`
    UPDATE extension_refresh_token
    SET extension_refresh_token_revoked_at = NOW()
    WHERE extension_refresh_token_hash = ${hashRefreshToken(rawToken)}
      AND extension_refresh_token_revoked_at IS NULL
  `)

export const revokeChain = async (chainId: string) =>
  pg.queryAsync(sql`
    UPDATE extension_refresh_token
    SET extension_refresh_token_revoked_at = NOW()
    WHERE extension_refresh_token_chain_id = ${chainId}
      AND extension_refresh_token_revoked_at IS NULL
  `)
