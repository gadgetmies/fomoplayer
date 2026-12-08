// Connects the shared pg pool read-only. truth-from-akin.ts points
// DATABASE_URL at production for track metadata; it must never write there.
// Require this module before anything that loads `fomoplayer_shared` so the
// pool picks up the option.

import { withReadOnlyOption } from './local-fingerprints'

for (const name of ['DATABASE_URL_PRIVATE', 'DATABASE_URL']) {
  if (process.env[name]) process.env[name] = withReadOnlyOption(process.env[name] as string)
}
// The pool sets statement_timeout from this and fails on an unset value.
process.env.STATEMENT_TIMEOUT = process.env.STATEMENT_TIMEOUT || '300s'
if (!process.env.DATABASE_URL_PRIVATE && !process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL must point at the database holding the tracks (production)')
}

import shared = require('fomoplayer_shared')
const pg = shared.db.pg
import sql from 'sql-template-strings'

// Refuses to continue unless the session really is read-only.
const assertReadOnly = async () => {
  const [{ default_transaction_read_only: readOnly }] = await pg.queryRowsAsync<{ default_transaction_read_only: string }>(sql`SHOW default_transaction_read_only`)
  if (readOnly !== 'on')
    throw new Error(`database session is not read-only (default_transaction_read_only=${readOnly})`)
}

export { pg, assertReadOnly }
