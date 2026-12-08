import assert = require('assert')
import fs = require('fs')
import path = require('path')
import { test, type TestContext } from 'cascade-test'
import { initDb } from '../../lib/db'
import { loadFingerprints } from '../../lib/fingerprint-fixtures'
import { openLocalFingerprintSchema } from '../../lib/local-fingerprint-db'
import { matchFingerprints } from '../../../routes/shared/db/fingerprint-matching'

// The JavaScript matcher (DJ-set tools) and analyser/sample_matching.py
// (user samples) must give the same rows. Both reproduce this golden file:
// every fixture seeded as a preview, each sample fixture matched with the
// production settings. Rows name previews by fixture, because ids differ
// between the two test suites. Regenerate it after a deliberate matcher change
// with MATCHER_PARITY_UPDATE=1 and rerun analyser/test_sample_matching.py.
const GOLDEN = path.join(__dirname, '../../fixtures/sample-matching/matcher-parity.json')
const PREVIEWS = [
  'mantra_full',
  'mantra_preview',
  'mantra_full_speed108',
  'serious_sound_full',
  'serious_sound_preview',
  'serious_sound_full_tempo092',
]
const SAMPLES = [
  'mantra_rec',
  'mantra_full',
  'mantra_full_speed108',
  'serious_sound_rec',
  'serious_sound_full',
  'serious_sound_full_tempo092',
]
const SETTINGS = { threshold: 0.008, bucketSeconds: 0.5, peakBucketMin: 3, maxTempoDeviation: 0.08 }

test({
  setup: async () => {
    await initDb()
    const local = await openLocalFingerprintSchema()
    const previewNames: Record<string, string> = {}
    for (const name of PREVIEWS) previewNames[await local.seedPreview(name, loadFingerprints(name))] = name
    const sampleIds: Record<string, number> = {}
    for (const name of SAMPLES) sampleIds[name] = await local.seedSample(name, loadFingerprints(name))
    // Six full matches take a few seconds on a loaded machine.
    return { local, previewNames, sampleIds, timeout: 60000 }
  },
  teardown: ({ local }: TestContext = {}) => local.close(),

  'the JavaScript matcher reproduces the golden rows': async ({ local, previewNames, sampleIds }: TestContext = {}) => {
    const results: Record<string, unknown[]> = {}
    for (const name of SAMPLES) {
      const { rows } = await matchFingerprints({ sampleId: sampleIds[name] }, { ...SETTINGS, db: local.db })
      results[name] = rows.map((row) => ({
        preview: previewNames[row.store__track_preview_id],
        score: row.match_score,
        matching_hashes: row.matching_hashes,
        tempo_factor: row.peak_tempo_factor,
        offset_seconds: row.peak_offset_seconds + 0, // JSON has no -0
      }))
    }
    const actual = { settings: SETTINGS, previews: PREVIEWS, results }
    if (process.env.MATCHER_PARITY_UPDATE === '1') {
      fs.writeFileSync(GOLDEN, `${JSON.stringify(actual, null, 2)}\n`)
    }
    assert.deepStrictEqual(actual, JSON.parse(fs.readFileSync(GOLDEN, 'utf8')))
  },
})
