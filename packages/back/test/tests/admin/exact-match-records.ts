'use strict'

// The analyser keeps fingerprints in its local database; production records
// only that a preview or sample was fingerprinted (with the fingerprinter
// version) and adds the matches the analyser's matcher finds.

import assert = require('assert')
import { test, type TestContext } from 'cascade-test'
import express = require('express')
import supertest = require('supertest')
import sql from 'sql-template-strings'

import { initDb, pg } from '../../lib/db'
import adminApi = require('../../../routes/admin/api')
import adminDb = require('../../../routes/admin/db')

const { recordFingerprintedHandler, addSampleMatchesHandler } = adminApi
const { recordPreviewFingerprinted, recordAudioSampleFingerprinted } = adminDb

// Only the methods the handlers call are provided
const silentLog = { info: () => {}, warn: () => {}, error: () => {} } as unknown as ReturnType<
  typeof import('fomoplayer_shared').logger
>

const recordApp = (calls: unknown[][]) => {
  const app = express()
  app.use(express.json())
  app.post(
    '/record',
    recordFingerprintedHandler({
      idField: 'preview_id',
      label: 'preview',
      record: async (id, version) => calls.push(['record', id, version]),
      afterRecord: async (id) => calls.push(['afterRecord', id]),
      log: silentLog,
    }),
  )
  return app
}

// any: the tests record whatever arguments the handler passes
const matchesApp = (add: (...args: any[]) => Promise<boolean>) => {
  const app = express()
  app.use(express.json())
  app.post('/samples/:sampleId/matches', addSampleMatchesHandler({ add, log: silentLog }))
  return app
}

test({
  'record endpoint': {
    'records the preview and releases its audio': async () => {
      const calls: unknown[][] = []
      const res = await supertest(recordApp(calls)).post('/record').send({ preview_id: 7, version: 'v1' })
      assert.strictEqual(res.status, 200)
      assert.deepStrictEqual(calls, [
        ['record', 7, 'v1'],
        ['afterRecord', 7],
      ])
    },

    'refuses fingerprint rows from an old analyser': async () => {
      const calls: unknown[][] = []
      const res = await supertest(recordApp(calls))
        .post('/record')
        .send({ preview_id: 7, version: 'v1', fingerprints: [{ hash: 1 }] })
      assert.strictEqual(res.status, 400)
      assert.match(res.body.error, /local fingerprint database/)
      assert.deepStrictEqual(calls, [])
    },

    'requires a version': async () => {
      const calls: unknown[][] = []
      const res = await supertest(recordApp(calls)).post('/record').send({ preview_id: 7 })
      assert.strictEqual(res.status, 400)
      assert.deepStrictEqual(calls, [])
    },
  },

  'match upload endpoint': {
    'passes the matches on': async () => {
      const calls: unknown[][] = []
      const app = matchesApp(async (...args) => {
        calls.push(args)
        return true
      })
      const matches = [{ preview_id: 3, score: 9, offset_seconds: 1.5, tempo_factor: 1.02 }]
      const res = await supertest(app)
        .post('/samples/12/matches')
        .send({ matches, threshold: 0.008, bucket_seconds: 0.5 })
      assert.strictEqual(res.status, 200)
      assert.deepStrictEqual(calls, [[12, matches, 0.008, 0.5]])
    },

    'answers 404 for a sample that no longer exists': async () => {
      const res = await supertest(matchesApp(async () => false))
        .post('/samples/12/matches')
        .send({ matches: [], threshold: 0.008, bucket_seconds: 0.5 })
      assert.strictEqual(res.status, 404)
    },

    'rejects a body without settings': async () => {
      const res = await supertest(matchesApp(async () => true))
        .post('/samples/12/matches')
        .send({ matches: [] })
      assert.strictEqual(res.status, 400)
    },
  },

  'stored records': {
    setup: async () => {
      await initDb()
      const [{ track_id: trackId }] = await pg.queryRowsAsync(
        sql`INSERT INTO track (track_title) VALUES ('exact-match-records') RETURNING track_id`,
      )
      const [{ store__track_id: storeTrackId }] = await pg.queryRowsAsync(sql`
        INSERT INTO store__track (track_id, store_id, store__track_store_id)
        VALUES (${trackId}, 1, ${`exact-match-records-${trackId}`}) RETURNING store__track_id`)
      const [{ store__track_preview_id: previewId }] = await pg.queryRowsAsync(sql`
        INSERT INTO store__track_preview (store__track_id, store__track_preview_url, store__track_preview_format)
        VALUES (${storeTrackId}, 'http://example.com/p.mp3', 'mp3') RETURNING store__track_preview_id`)
      const [{ meta_account_user_id: userId }] = await pg.queryRowsAsync(
        sql`INSERT INTO meta_account (meta_account_user_id) VALUES (DEFAULT) RETURNING meta_account_user_id`,
      )
      const [{ user_notification_audio_sample_id: sampleId }] = await pg.queryRowsAsync(sql`
        INSERT INTO user_notification_audio_sample
          (meta_account_user_id, user_notification_audio_sample_bucket_name, user_notification_audio_sample_object_key,
           user_notification_audio_sample_url, user_notification_audio_sample_file_size,
           user_notification_audio_sample_file_type)
        VALUES (${userId}, 'bucket', 'exact-match-records', 'http://example.com/s.mp3', 1, 'audio/mp3')
        RETURNING user_notification_audio_sample_id`)
      return { trackId, previewId, userId, sampleId }
    },
    teardown: async ({ trackId, previewId, userId }: TestContext = {}) => {
      await pg.queryAsync(sql`DELETE FROM store__track_preview WHERE store__track_preview_id = ${previewId}`)
      await pg.queryAsync(sql`DELETE FROM store__track WHERE track_id = ${trackId}`)
      await pg.queryAsync(sql`DELETE FROM track WHERE track_id = ${trackId}`)
      await pg.queryAsync(sql`DELETE FROM meta_account WHERE meta_account_user_id = ${userId}`)
    },

    'a preview record keeps the latest version': async ({ previewId }: TestContext = {}) => {
      await recordPreviewFingerprinted(previewId, 'v1')
      await recordPreviewFingerprinted(previewId, 'v2')
      const rows = await pg.queryRowsAsync(sql`
        SELECT store__track_preview_fingerprint_version AS version FROM store__track_preview_fingerprint_meta
        WHERE store__track_preview_id = ${previewId}`)
      assert.deepStrictEqual(rows, [{ version: 'v2' }])
    },

    'a sample with no fingerprints is still recorded': async ({ sampleId }: TestContext = {}) => {
      await recordAudioSampleFingerprinted(sampleId, 'v1')
      const rows = await pg.queryRowsAsync(sql`
        SELECT user_notification_audio_sample_fingerprint_version AS version
        FROM user_notification_audio_sample_fingerprint_meta WHERE user_notification_audio_sample_id = ${sampleId}`)
      assert.deepStrictEqual(rows, [{ version: 'v1' }])
    },
  },
})
