// Read-only connection to the analyser's local fingerprint database
// (analyser/local_fingerprints.sql), which holds every preview fingerprint;
// production keeps only a "fingerprinted" record per preview.

const createPool = require('pg-using-bluebird')
const sql = require('sql-template-strings')

const DEFAULT_URL = 'postgres://localhost:55451/fomoplayer_fingerprints'
const READ_ONLY_OPTION = '-c default_transaction_read_only=on'

const withReadOnlyOption = (databaseUrl) => {
  const url = new URL(databaseUrl)
  const options = url.searchParams.get('options')
  url.searchParams.set('options', options ? `${options} ${READ_ONLY_OPTION}` : READ_ONLY_OPTION)
  // libpq does not decode `+` as a space (URLSearchParams encodes it so).
  return url.toString().replace(/\+/g, '%20')
}

const localFingerprintUrl = () => withReadOnlyOption(process.env.LOCAL_FINGERPRINT_DATABASE_URL || DEFAULT_URL)

// Opens the pool and refuses to continue unless the session is read-only.
const openLocalFingerprints = async () => {
  const url = localFingerprintUrl()
  const db = createPool({ dbUrl: url, statementTimeout: '300s', ssl: false })
  let readOnly
  try {
    ;[{ default_transaction_read_only: readOnly }] = await db.queryRowsAsync(sql`SHOW default_transaction_read_only`)
  } catch (error) {
    throw new Error(
      `cannot reach the local fingerprint database (LOCAL_FINGERPRINT_DATABASE_URL, default ${DEFAULT_URL}): ` +
        `${error.message}; start it as analyser/README.md says`,
    )
  }
  if (readOnly !== 'on')
    throw new Error(`fingerprint database session is not read-only (default_transaction_read_only=${readOnly})`)
  return { db, url }
}

module.exports = { DEFAULT_URL, withReadOnlyOption, localFingerprintUrl, openLocalFingerprints }
