'use strict'
import crypto = require('crypto')
import sql from 'sql-template-strings'
import shared = require('fomoplayer_shared')
const pg = shared.db.pg
import config = require('../config')

const hashApiKey = (rawKey: string) =>
  crypto.createHmac('sha256', config.cryptoKey as string).update(rawKey).digest('hex')

export { hashApiKey }

// Effectively-unlimited rate limits assigned to API keys minted for admin
// accounts. Well under the Postgres INTEGER maximum (2,147,483,647), so the
// existing columns and rate limiter are untouched — the sliding-window check
// simply never trips for these keys.
const ADMIN_API_KEY_RATE_LIMITS = { ratePerMinute: 1_000_000_000, ratePerDay: 1_000_000_000 }

export { ADMIN_API_KEY_RATE_LIMITS }

// When `limits` is provided, the per-minute/per-day rate limit columns are set
// explicitly; otherwise they are omitted so the table defaults (60/1000) apply.
interface RateLimits {
  ratePerMinute: number
  ratePerDay: number
}

export interface ApiKeyRow {
  api_key_id: number
  api_key_prefix: string
  api_key_name: string
  api_key_created_at: Date
}

export interface ApiKeyAuthRow {
  api_key_id: number
  meta_account_user_id: number
  rate_limit_per_minute: number
  rate_limit_per_day: number
  api_key_revoked_at: Date | null
}

export interface ApiKeyListRow extends ApiKeyRow {
  api_key_last_used_at: Date | null
}

export const createApiKey = async (userId: number | string, rawKey: string, name: string, limits?: RateLimits) => {
  const hash = hashApiKey(rawKey)
  const prefix = rawKey.slice(0, 8)
  const rows = await pg.queryRowsAsync<ApiKeyRow>(
    limits
      ? sql`
        INSERT INTO api_key (api_key_hash, api_key_prefix, api_key_name, meta_account_user_id, rate_limit_per_minute, rate_limit_per_day)
        VALUES (${hash}, ${prefix}, ${name}, ${userId}, ${limits.ratePerMinute}, ${limits.ratePerDay})
        RETURNING api_key_id, api_key_prefix, api_key_name, api_key_created_at
      `
      : sql`
        INSERT INTO api_key (api_key_hash, api_key_prefix, api_key_name, meta_account_user_id)
        VALUES (${hash}, ${prefix}, ${name}, ${userId})
        RETURNING api_key_id, api_key_prefix, api_key_name, api_key_created_at
      `,
  )
  return rows[0]
}

export const findApiKeyByRaw = async (rawKey: string) => {
  const hash = hashApiKey(rawKey)
  const rows = await pg.queryRowsAsync<ApiKeyAuthRow>(sql`
    SELECT api_key_id, meta_account_user_id, rate_limit_per_minute, rate_limit_per_day, api_key_revoked_at
    FROM api_key WHERE api_key_hash = ${hash}
  `)
  return rows[0] ?? null
}

export const touchApiKey = (apiKeyId: number) =>
  pg.queryAsync(sql`UPDATE api_key SET api_key_last_used_at = NOW() WHERE api_key_id = ${apiKeyId}`)

export const listApiKeys = (userId: number) =>
  pg.queryRowsAsync<ApiKeyListRow>(sql`
    SELECT api_key_id, api_key_prefix, api_key_name, api_key_created_at, api_key_last_used_at
    FROM api_key
    WHERE meta_account_user_id = ${userId} AND api_key_revoked_at IS NULL
    ORDER BY api_key_created_at DESC
  `)

export const revokeApiKey = (apiKeyId: number, userId: number) =>
  pg.queryAsync(sql`
    UPDATE api_key SET api_key_revoked_at = NOW()
    WHERE api_key_id = ${apiKeyId} AND meta_account_user_id = ${userId}
  `)
