import assert = require('assert')
import { test, type TestContext } from 'cascade-test'
import { initDb } from '../../lib/db'
import { loadFingerprints } from '../../lib/fingerprint-fixtures'
import { openLocalFingerprintSchema } from '../../lib/local-fingerprint-db'
import { matchFingerprints, type FingerprintMatch } from '../../../routes/shared/db/fingerprint-matching'

// The binding fixture ranks of the sample-matching spec, for the matcher the
// DJ-set tools use, on a copy of the analyser's local fingerprint schema.
// analyser/test_sample_matching.py checks the Python matcher against the same
// rows through test/fixtures/sample-matching/matcher-parity.json.
const FIXTURES = [
  'mantra_full',
  'mantra_preview',
  'mantra_rec',
  'serious_sound_full',
  'serious_sound_preview',
  'serious_sound_rec',
]

const REGRESSION_THRESHOLD = 0.008
const MATCHER_OPTIONS = {
  threshold: REGRESSION_THRESHOLD,
  bucketSeconds: 0.5,
  peakBucketMin: 3,
  maxTempoDeviation: 0.08,
}

// Every fixture is both a preview and a sample.
const seedAllFixtures = async () => {
  const local = await openLocalFingerprintSchema()
  const sampleIds: Record<string, number> = {}
  const previewIds: Record<string, number> = {}
  for (const name of FIXTURES) {
    const fps = loadFingerprints(name)
    previewIds[name] = await local.seedPreview(name, fps)
    sampleIds[name] = await local.seedSample(name, fps)
  }
  const match = async (sampleId: number) =>
    (await matchFingerprints({ sampleId }, { ...MATCHER_OPTIONS, db: local.db })).rows
  return { local, match, sampleIds, previewIds }
}

const rankOfFixture = (
  rows: FingerprintMatch[],
  previewIds: Record<string, number>,
  expectedFixtureName: string,
  excludeFixtureName?: string,
) => {
  const excludeId = excludeFixtureName ? String(previewIds[excludeFixtureName]) : null
  const filtered = rows.filter((r) => String(r.store__track_preview_id) !== excludeId)
  const target = String(previewIds[expectedFixtureName])
  return filtered.findIndex((r) => String(r.store__track_preview_id) === target) + 1 || -1
}

test({
  setup: async () => {
    await initDb()
  },

  'matchFingerprints binding pairs (Decision 0 = scoring)': {
    setup: seedAllFixtures,
    teardown: ({ local }: TestContext = {}) => local.close(),

    'mantra_rec returns mantra_full at rank 1 and mantra_preview at rank 2': async ({
      match,
      sampleIds,
      previewIds,
    }: TestContext = {}) => {
      const rows = await match(sampleIds.mantra_rec)
      assert.ok(rows.length >= 2, `expected at least 2 matches, got ${rows.length}`)
      assert.strictEqual(
        rankOfFixture(rows, previewIds, 'mantra_full', 'mantra_rec'),
        1,
        'mantra_full should rank 1 for mantra_rec sample',
      )
      assert.strictEqual(
        rankOfFixture(rows, previewIds, 'mantra_preview', 'mantra_rec'),
        2,
        'mantra_preview should rank 2 for mantra_rec sample',
      )
    },

    // full and preview are both correct candidates for the same track; which
    // of the two wins flips with SAMPLE_MATCH_BUCKET_SECONDS (26 vs 29 at
    // 0.5 s, 11 vs 8 at 0.05 s), so only occupancy of the top 2 is binding.
    'serious_sound_rec returns serious_sound_full and serious_sound_preview as the top 2': async ({
      match,
      sampleIds,
      previewIds,
    }: TestContext = {}) => {
      const rows = await match(sampleIds.serious_sound_rec)
      assert.ok(rows.length >= 2, `expected at least 2 matches, got ${rows.length}`)
      const ranks = [
        rankOfFixture(rows, previewIds, 'serious_sound_full', 'serious_sound_rec'),
        rankOfFixture(rows, previewIds, 'serious_sound_preview', 'serious_sound_rec'),
      ]
      assert.deepStrictEqual(
        ranks.slice().sort(),
        [1, 2],
        `serious_sound_full and serious_sound_preview should occupy ranks 1-2 for serious_sound_rec sample, got ranks ${ranks}`,
      )
    },

    'mantra_full returns mantra_preview at rank 1': async ({ match, sampleIds, previewIds }: TestContext = {}) => {
      const rows = await match(sampleIds.mantra_full)
      assert.ok(rows.length >= 1, `expected at least 1 match, got ${rows.length}`)
      assert.strictEqual(
        rankOfFixture(rows, previewIds, 'mantra_preview', 'mantra_full'),
        1,
        'mantra_preview should rank 1 for mantra_full sample',
      )
    },

    'serious_sound_full returns serious_sound_preview at rank 1': async ({
      match,
      sampleIds,
      previewIds,
    }: TestContext = {}) => {
      const rows = await match(sampleIds.serious_sound_full)
      assert.ok(rows.length >= 1, `expected at least 1 match, got ${rows.length}`)
      assert.strictEqual(
        rankOfFixture(rows, previewIds, 'serious_sound_preview', 'serious_sound_full'),
        1,
        'serious_sound_preview should rank 1 for serious_sound_full sample',
      )
    },

    'cross-group: mantra_rec does not surface any serious_sound_* preview above threshold': async ({
      match,
      sampleIds,
      previewIds,
    }: TestContext = {}) => {
      const rows = await match(sampleIds.mantra_rec)
      for (const name of ['serious_sound_full', 'serious_sound_preview', 'serious_sound_rec']) {
        assert.strictEqual(
          rankOfFixture(rows, previewIds, name, 'mantra_rec'),
          -1,
          `${name} should not surface for mantra_rec sample at threshold ${REGRESSION_THRESHOLD}`,
        )
      }
    },

    'cross-group: serious_sound_rec does not surface any mantra_* preview above threshold': async ({
      match,
      sampleIds,
      previewIds,
    }: TestContext = {}) => {
      const rows = await match(sampleIds.serious_sound_rec)
      for (const name of ['mantra_full', 'mantra_preview', 'mantra_rec']) {
        assert.strictEqual(
          rankOfFixture(rows, previewIds, name, 'serious_sound_rec'),
          -1,
          `${name} should not surface for serious_sound_rec sample at threshold ${REGRESSION_THRESHOLD}`,
        )
      }
    },
  },
})
