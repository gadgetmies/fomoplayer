"""The Python sample matcher: parity with the JavaScript matcher through the
shared golden file, incremental passes equal to full matches, add-only
uploads."""

import json
import os
import unittest
from unittest import mock

import local_fingerprints
import sample_matching
from local_db_testing import LocalSchema, server_url

FIXTURES = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                        '..', 'packages', 'back', 'test', 'fixtures', 'sample-matching')
with open(os.path.join(FIXTURES, 'matcher-parity.json')) as f:
    GOLDEN = json.load(f)
SETTINGS = sample_matching.Settings(threshold=GOLDEN['settings']['threshold'],
                                    bucket_seconds=GOLDEN['settings']['bucketSeconds'],
                                    peak_bucket_min=GOLDEN['settings']['peakBucketMin'],
                                    max_tempo_deviation=GOLDEN['settings']['maxTempoDeviation'])
PREVIEW_IDS = {name: 101 + i for i, name in enumerate(GOLDEN['previews'])}
SAMPLE_IDS = {name: 201 + i for i, name in enumerate(GOLDEN['results'])}


def load(name):
    with open(os.path.join(FIXTURES, f'{name}.json')) as f:
        return json.load(f)['fingerprints']


def preview(name):
    pid = PREVIEW_IDS[name]
    return {'id': pid, 'store__track_id': pid, 'track_id': pid, 'store_id': 1}


class TempoGridTest(unittest.TestCase):
    def test_zero_deviation_is_slope_one(self):
        self.assertEqual(sample_matching.tempo_factor_grid(0, 0.5, 120), [1.0])

    def test_grid_is_symmetric_and_reaches_the_deviation(self):
        grid = sample_matching.tempo_factor_grid(0.08, 0.5, 30)
        self.assertIn(1.0, grid)
        self.assertEqual((grid[0], grid[-1]), (0.92, 1.08))
        self.assertEqual(len(grid) % 2, 1)

    def test_step_is_clamped(self):
        grid = sample_matching.tempo_factor_grid(0.08, 0.5, 3600)
        self.assertGreaterEqual(grid[1] - grid[0], 0.0025 - 1e-9)

    def test_missing_threshold_stops_matching(self):
        with self.assertRaisesRegex(sample_matching.MatchingError, 'SAMPLE_MATCH_DEFAULT_THRESHOLD'):
            sample_matching.Settings.from_env({})


@unittest.skipUnless(server_url(), 'no Postgres: set LOCAL_FINGERPRINT_TEST_DATABASE_URL or install postgresql@17')
class SampleMatchingTest(unittest.TestCase):
    def setUp(self):
        self.db = LocalSchema()
        self.conn = self.db.conn

    def tearDown(self):
        self.db.close()

    def store_samples(self):
        for name, sample_id in SAMPLE_IDS.items():
            local_fingerprints.store_sample(self.conn, sample_id, load(name), 'v')

    def store_previews(self, names):
        for name in names:
            local_fingerprints.store_preview(self.conn, preview(name), load(name), 'v')

    def named_results(self):
        names = {pid: name for name, pid in PREVIEW_IDS.items()}
        out = {}
        with self.conn.cursor() as cur:
            for name, sample_id in SAMPLE_IDS.items():
                out[name] = [{'preview': names[r['preview_id']], 'score': r['score'],
                              'matching_hashes': r['matching_hashes'], 'tempo_factor': r['tempo_factor'],
                              'offset_seconds': r['offset_seconds']}
                             for r in sample_matching.results(cur, sample_id, SETTINGS)]
        self.conn.commit()
        return out

    def test_full_match_reproduces_the_golden_rows(self):
        self.store_previews(GOLDEN['previews'])
        self.store_samples()
        for sample_id in SAMPLE_IDS.values():
            sample_matching.match_sample(self.conn, sample_id, SETTINGS)
        self.assertEqual(self.named_results(), GOLDEN['results'])

    def test_passes_over_new_previews_in_batches_equal_a_full_match(self):
        self.store_samples()
        previews = GOLDEN['previews']
        for batch in (previews[:2], previews[2:3], previews[3:]):
            self.store_previews(batch)
            self.assertEqual(sample_matching.match_new_previews(self.conn, SETTINGS), len(batch))
        self.assertEqual(sample_matching.match_new_previews(self.conn, SETTINGS), 0)
        self.assertEqual(self.named_results(), GOLDEN['results'])

    def test_a_preview_seen_by_both_a_full_match_and_a_pass_counts_once(self):
        self.store_samples()
        self.store_previews(GOLDEN['previews'])
        for sample_id in SAMPLE_IDS.values():
            sample_matching.match_sample(self.conn, sample_id, SETTINGS)
        # The previews are still unmatched, as if stored during the full match.
        sample_matching.match_new_previews(self.conn, SETTINGS)
        self.assertEqual(self.named_results(), GOLDEN['results'])

    def test_ties_at_the_candidate_cut_keep_the_lower_preview_ids(self):
        sample = [{'hash': h, 'position': 0.0, 'f1': 0} for h in range(1, 11)]
        local_fingerprints.store_sample(self.conn, 1, sample, 'v')
        same = [{'hash': h, 'position': 1.0, 'f1': 0} for h in range(1, 11)]
        with mock.patch.object(sample_matching, 'CANDIDATE_LIMIT', 2):
            for pid in (30, 20, 10):  # arrive highest id first, one pass each
                local_fingerprints.store_preview(self.conn, {'id': pid, 'store__track_id': pid, 'track_id': pid,
                                                             'store_id': 1}, same, 'v')
                sample_matching.match_new_previews(self.conn, SETTINGS)
            with self.conn.cursor() as cur:
                cur.execute('SELECT store__track_preview_id FROM user_notification_audio_sample_candidate ORDER BY 1')
                incremental = [r[0] for r in cur.fetchall()]
            sample_matching.match_all(self.conn, SETTINGS)
            with self.conn.cursor() as cur:
                cur.execute('SELECT store__track_preview_id FROM user_notification_audio_sample_candidate ORDER BY 1')
                full = [r[0] for r in cur.fetchall()]
        self.assertEqual(incremental, [10, 20])
        self.assertEqual(full, [10, 20])

    def test_upload_sends_pending_results_once_and_forgets_deleted_samples(self):
        self.store_previews(GOLDEN['previews'])
        self.store_samples()
        sample_matching.match_all(self.conn, SETTINGS)
        posted = {}

        def post(sample_id, payload):
            posted[sample_id] = payload
            return 404 if sample_id == SAMPLE_IDS['mantra_rec'] else 200

        uploaded = sample_matching.upload_pending(self.conn, SETTINGS, post=post)
        self.assertEqual(uploaded, len(SAMPLE_IDS) - 1)
        mantra_full = posted[SAMPLE_IDS['mantra_full']]
        self.assertEqual(mantra_full['threshold'], 0.008)
        self.assertEqual([m['preview_id'] for m in mantra_full['matches']],
                         [PREVIEW_IDS[r['preview']] for r in GOLDEN['results']['mantra_full']])
        with self.conn.cursor() as cur:
            cur.execute('SELECT COUNT(*) FROM user_notification_audio_sample_fingerprint WHERE '
                        'user_notification_audio_sample_id = %s', (SAMPLE_IDS['mantra_rec'],))
            self.assertEqual(cur.fetchone()[0], 0)
        self.conn.commit()
        posted.clear()
        self.assertEqual(sample_matching.upload_pending(self.conn, SETTINGS, post=post), 0)
        self.assertEqual(posted, {})


if __name__ == '__main__':
    unittest.main()
