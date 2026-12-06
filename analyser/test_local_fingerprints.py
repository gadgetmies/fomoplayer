"""The local fingerprint store: schema setup, write order, replacement."""

import unittest

import local_fingerprints
from local_db_testing import LocalSchema, server_url


def fps(n, offset=0):
    return [{'hash': 10**15 + offset + i, 'position': i * 0.008, 'f1': i % 100} for i in range(n)]


PREVIEW = {'id': 7, 'store__track_id': 70, 'track_id': 700, 'store_id': 1}


@unittest.skipUnless(server_url(), 'no Postgres: set LOCAL_FINGERPRINT_TEST_DATABASE_URL or install postgresql@17')
class LocalFingerprintsTest(unittest.TestCase):
    def setUp(self):
        self.db = LocalSchema(version='v1')
        self.conn = self.db.conn

    def tearDown(self):
        self.db.close()

    def query(self, sql, params=()):
        with self.conn.cursor() as cur:
            cur.execute(sql, params)
            rows = cur.fetchall()
        self.conn.commit()
        return rows

    def test_setup_is_idempotent_and_recorded(self):
        local_fingerprints.setup(self.conn, 'v1')
        local_fingerprints.check_schema_version(self.conn)
        self.assertEqual(self.query('SELECT local_fingerprint_schema_version FROM local_fingerprint_schema'),
                         [(local_fingerprints.SCHEMA_VERSION,)])

    def test_old_schema_is_refused_with_the_setup_command(self):
        self.query('UPDATE local_fingerprint_schema SET local_fingerprint_schema_version = 0 RETURNING 1')
        with self.assertRaisesRegex(local_fingerprints.LocalFingerprintsError, 'local_fingerprints.py --setup'):
            self.db.connect()

    def test_unreachable_database_names_the_setting(self):
        with self.assertRaisesRegex(local_fingerprints.LocalFingerprintsError, 'LOCAL_FINGERPRINT_DATABASE_URL'):
            local_fingerprints.connect('postgresql://127.0.0.1:1/none')

    def test_store_preview_writes_rows_meta_and_map(self):
        local_fingerprints.store_preview(self.conn, PREVIEW, fps(5), 'v2')
        self.assertEqual(self.query('SELECT COUNT(*) FROM store__track_preview_fingerprint'), [(5,)])
        self.assertEqual(
            self.query("""SELECT store__track_preview_fingerprint_count, store__track_preview_fingerprint_version,
                                 store__track_preview_fingerprint_matched_at IS NULL
                          FROM store__track_preview_fingerprint_meta WHERE store__track_preview_id = 7"""),
            [(5, 'v2', True)])
        self.assertEqual(self.query('SELECT store__track_id, track_id, store_id FROM store__track_preview'),
                         [(70, 700, 1)])
        self.assertEqual(self.query('SELECT store__track_preview_fingerprint_hash FROM store__track_preview_fingerprint '
                                    'ORDER BY 1 LIMIT 1'), [(10**15,)])

    def test_storing_again_replaces_rows_and_makes_the_preview_unmatched(self):
        local_fingerprints.store_preview(self.conn, PREVIEW, fps(5), 'v1')
        self.query("""INSERT INTO user_notification_audio_sample_candidate
                        (user_notification_audio_sample_id, store__track_preview_id,
                         user_notification_audio_sample_candidate_matching_hashes) VALUES (1, 7, 3) RETURNING 1""")
        self.query('UPDATE store__track_preview_fingerprint_meta SET store__track_preview_fingerprint_matched_at = NOW() RETURNING 1')
        local_fingerprints.store_preview(self.conn, PREVIEW, fps(3, offset=100), 'v1')
        self.assertEqual(self.query('SELECT COUNT(*) FROM store__track_preview_fingerprint'), [(3,)])
        self.assertEqual(self.query('SELECT store__track_preview_fingerprint_matched_at IS NULL '
                                    'FROM store__track_preview_fingerprint_meta'), [(True,)])
        self.assertEqual(self.query('SELECT COUNT(*) FROM user_notification_audio_sample_candidate'), [(0,)])

    def test_zero_fingerprints_still_records_the_preview(self):
        local_fingerprints.store_preview(self.conn, PREVIEW, [], 'v1')
        self.assertEqual(self.query('SELECT store__track_preview_fingerprint_count FROM store__track_preview_fingerprint_meta'),
                         [(0,)])

    def test_store_and_delete_sample(self):
        local_fingerprints.store_sample(self.conn, 3, fps(4), 'v1')
        self.assertEqual(self.query("""SELECT user_notification_audio_sample_fingerprint_count,
                                              user_notification_audio_sample_fingerprint_matched_at IS NULL
                                       FROM user_notification_audio_sample_fingerprint_meta"""), [(4, True)])
        local_fingerprints.delete_sample(self.conn, 3)
        self.assertEqual(self.query('SELECT COUNT(*) FROM user_notification_audio_sample_fingerprint'), [(0,)])
        self.assertEqual(self.query('SELECT COUNT(*) FROM user_notification_audio_sample_fingerprint_meta'), [(0,)])

    def test_setup_backfills_versions_and_sample_meta_of_an_older_copy(self):
        self.query("""INSERT INTO store__track_preview_fingerprint_meta
                        (store__track_preview_id, store__track_preview_fingerprint_count,
                         store__track_preview_fingerprint_extracted_at) VALUES (9, 2, NOW()) RETURNING 1""")
        self.query("""INSERT INTO user_notification_audio_sample_fingerprint
                        (user_notification_audio_sample_id, user_notification_audio_sample_fingerprint_hash)
                      VALUES (5, 1), (5, 2) RETURNING 1""")
        local_fingerprints.setup(self.conn, 'backfilled')
        self.assertEqual(self.query('SELECT store__track_preview_fingerprint_version FROM store__track_preview_fingerprint_meta'),
                         [('backfilled',)])
        self.assertEqual(self.query("""SELECT user_notification_audio_sample_fingerprint_count,
                                              user_notification_audio_sample_fingerprint_version
                                       FROM user_notification_audio_sample_fingerprint_meta"""), [(2, 'backfilled')])


if __name__ == '__main__':
    unittest.main()
