// A throwaway copy of the analyser's local fingerprint database
// (analyser/local_fingerprints.sql) in its own Postgres schema of the test
// database. Production holds no fingerprints, so the JavaScript matcher, which
// the DJ-set tools run against the local database, is tested here.

import * as fs from 'fs'
import * as path from 'path'
import sql from 'sql-template-strings'
import createPool from 'pg-using-bluebird'
import { pg } from './db'

const SCHEMA_FILE = path.join(__dirname, '../../../../analyser/local_fingerprints.sql')

interface Fingerprint {
  hash: string | number | bigint
  position: number
  f1?: number | null
}

const payload = (fingerprints: Fingerprint[]) =>
  JSON.stringify(
    fingerprints.map((fp: Fingerprint) => ({ hash: String(fp.hash), position: fp.position, f1: fp.f1 ?? null })),
  )

// Returns { db, schema, seedPreview, seedSample, close }. `db` has
// queryRowsAsync/queryAsync with search_path set to the schema only, so the
// matcher's unqualified table names resolve there.
export const openLocalFingerprintSchema = async () => {
  const schema = `local_fp_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
  await pg.queryAsync(`CREATE SCHEMA ${schema}`)
  const url = new URL(process.env.DATABASE_URL!)
  url.searchParams.set('options', `-c search_path=${schema}`)
  const db = createPool({ dbUrl: url.toString(), statementTimeout: '0', ssl: false })
  await db.queryAsync(fs.readFileSync(SCHEMA_FILE, 'utf8'))

  let nextId = 1
  const seedPreview = async (name: string, fingerprints: Fingerprint[]) => {
    const previewId = nextId++
    await db.queryAsync(sql`
      INSERT INTO store__track_preview (store__track_preview_id, store__track_id, track_id, store_id)
      VALUES (${previewId}, ${previewId}, ${previewId}, 1)`)
    await db.queryAsync(sql`
      INSERT INTO store__track_preview_fingerprint
        (store__track_preview_id, store__track_preview_fingerprint_hash,
         store__track_preview_fingerprint_position, store__track_preview_fingerprint_frequency_bin)
      SELECT ${previewId}, rec.hash::BIGINT, rec.position, rec.f1
      FROM json_to_recordset(${payload(fingerprints)}::json) AS rec (hash TEXT, position REAL, f1 SMALLINT)`)
    return previewId
  }
  const seedSample = async (name: string, fingerprints: Fingerprint[]) => {
    const sampleId = nextId++
    await db.queryAsync(sql`
      INSERT INTO user_notification_audio_sample_fingerprint
        (user_notification_audio_sample_id, user_notification_audio_sample_fingerprint_hash,
         user_notification_audio_sample_fingerprint_position, user_notification_audio_sample_fingerprint_frequency_bin)
      SELECT ${sampleId}, rec.hash::BIGINT, rec.position, rec.f1
      FROM json_to_recordset(${payload(fingerprints)}::json) AS rec (hash TEXT, position REAL, f1 SMALLINT)`)
    return sampleId
  }
  const close = async () => {
    await db.end()
    await pg.queryAsync(`DROP SCHEMA ${schema} CASCADE`)
  }
  return { db, schema, seedPreview, seedSample, close }
}
