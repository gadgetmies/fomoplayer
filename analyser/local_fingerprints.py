"""The analyser's local fingerprint database.

Preview and sample fingerprints live only here (Postgres on the DJ drive);
production keeps a "fingerprinted by version X" row per preview and sample, and
the matches. Every write commits here before the worker records the preview or
sample in production, so production never marks something fingerprinted whose
fingerprints are not stored.

    python local_fingerprints.py --setup    # create or update the schema (hours on a full copy)

The connection comes from LOCAL_FINGERPRINT_DATABASE_URL.
"""

import argparse
import json
import os
import sys

import psycopg2
import psycopg2.extras

SCHEMA_VERSION = 1
SCHEMA_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'local_fingerprints.sql')
DEFAULT_URL = 'postgresql://localhost:55451/fomoplayer_fingerprints'
START_HINT = ('start it with: /opt/homebrew/opt/postgresql@17/bin/pg_ctl '
              '-D /Volumes/DJ/fomoplayer-fingerprints/pg -l /Volumes/DJ/fomoplayer-fingerprints/server.log '
              '-o "-p 55451" start (the DJ drive must be mounted)')


class LocalFingerprintsError(RuntimeError):
    """The local fingerprint database cannot be used; fingerprinting must stop."""


def database_url():
    return os.environ.get('LOCAL_FINGERPRINT_DATABASE_URL') or DEFAULT_URL


def connect(url=None, check_schema=True, options=None):
    """Open a connection, failing with a message that says how to fix it."""
    url = url or database_url()
    try:
        conn = psycopg2.connect(url, options=options) if options else psycopg2.connect(url)
    except psycopg2.OperationalError as error:
        raise LocalFingerprintsError(
            f'Cannot reach the local fingerprint database (LOCAL_FINGERPRINT_DATABASE_URL={url}): '
            f'{str(error).strip()}; {START_HINT}') from error
    if check_schema:
        try:
            check_schema_version(conn)
        except Exception:
            conn.close()
            raise
    return conn


def check_schema_version(conn):
    with conn.cursor() as cur:
        cur.execute("SELECT to_regclass('local_fingerprint_schema') IS NOT NULL")
        version = None
        if cur.fetchone()[0]:
            cur.execute('SELECT local_fingerprint_schema_version FROM local_fingerprint_schema')
            row = cur.fetchone()
            version = row[0] if row else None
    conn.rollback()
    if version != SCHEMA_VERSION:
        raise LocalFingerprintsError(
            f'The local fingerprint database has schema version {version}, expected {SCHEMA_VERSION}: '
            f'run `python local_fingerprints.py --setup` with the analyser paused')


def setup(conn, version):
    """Apply the schema file and backfill what older copies lack: the
    fingerprinter version of existing previews, and a meta row for every
    sample that has fingerprints."""
    with open(SCHEMA_FILE) as f:
        schema = f.read()
    with conn.cursor() as cur:
        cur.execute(schema)
        cur.execute(
            """UPDATE store__track_preview_fingerprint_meta
               SET store__track_preview_fingerprint_version = %s
               WHERE store__track_preview_fingerprint_version IS NULL""", (version,))
        cur.execute(
            """INSERT INTO user_notification_audio_sample_fingerprint_meta
                 (user_notification_audio_sample_id, user_notification_audio_sample_fingerprint_count,
                  user_notification_audio_sample_fingerprint_version,
                  user_notification_audio_sample_fingerprint_extracted_at)
               SELECT user_notification_audio_sample_id, COUNT(*), %s, NOW()
               FROM user_notification_audio_sample_fingerprint
               GROUP BY user_notification_audio_sample_id
               ON CONFLICT DO NOTHING""", (version,))
    conn.commit()


def _fingerprint_payload(fingerprints):
    # Hashes travel as strings: Panako hashes can exceed 2^53 in JSON readers.
    return json.dumps([{'hash': str(fp['hash']), 'position': fp.get('position'), 'f1': fp.get('f1')}
                       for fp in fingerprints])


def store_preview(conn, preview, fingerprints, version):
    """Store one preview's fingerprints, replacing earlier ones, in one
    transaction. `preview` carries id, store__track_id, track_id, store_id.
    The preview is left unmatched, and any candidates it had are dropped, so
    the next pass over new previews matches it afresh."""
    preview_id = preview['id']
    with conn.cursor() as cur:
        cur.execute(
            """INSERT INTO store__track_preview (store__track_preview_id, store__track_id, track_id, store_id)
               VALUES (%s, %s, %s, %s)
               ON CONFLICT (store__track_preview_id) DO UPDATE
                 SET store__track_id = EXCLUDED.store__track_id, track_id = EXCLUDED.track_id,
                     store_id = EXCLUDED.store_id""",
            (preview_id, preview['store__track_id'], preview['track_id'], preview['store_id']))
        cur.execute('DELETE FROM store__track_preview_fingerprint WHERE store__track_preview_id = %s',
                    (preview_id,))
        cur.execute(
            """INSERT INTO store__track_preview_fingerprint
                 (store__track_preview_id, store__track_preview_fingerprint_hash,
                  store__track_preview_fingerprint_position, store__track_preview_fingerprint_frequency_bin)
               SELECT %s, rec.hash::BIGINT, rec.position, rec.f1
               FROM json_to_recordset(%s::json) AS rec (hash TEXT, position REAL, f1 SMALLINT)""",
            (preview_id, _fingerprint_payload(fingerprints)))
        cur.execute(
            """DELETE FROM user_notification_audio_sample_candidate WHERE store__track_preview_id = %s""",
            (preview_id,))
        cur.execute(
            """INSERT INTO store__track_preview_fingerprint_meta
                 (store__track_preview_id, store__track_preview_fingerprint_count,
                  store__track_preview_fingerprint_version, store__track_preview_fingerprint_extracted_at,
                  store__track_preview_fingerprint_matched_at)
               VALUES (%s, %s, %s, NOW(), NULL)
               ON CONFLICT (store__track_preview_id) DO UPDATE
                 SET store__track_preview_fingerprint_count = EXCLUDED.store__track_preview_fingerprint_count,
                     store__track_preview_fingerprint_version = EXCLUDED.store__track_preview_fingerprint_version,
                     store__track_preview_fingerprint_extracted_at = NOW(),
                     store__track_preview_fingerprint_matched_at = NULL""",
            (preview_id, len(fingerprints), version))
    conn.commit()


def store_sample(conn, sample_id, fingerprints, version):
    """Store one sample's fingerprints, replacing earlier ones and its
    candidates; the sample then needs a full match."""
    with conn.cursor() as cur:
        cur.execute('DELETE FROM user_notification_audio_sample_fingerprint WHERE user_notification_audio_sample_id = %s',
                    (sample_id,))
        cur.execute(
            """INSERT INTO user_notification_audio_sample_fingerprint
                 (user_notification_audio_sample_id, user_notification_audio_sample_fingerprint_hash,
                  user_notification_audio_sample_fingerprint_position,
                  user_notification_audio_sample_fingerprint_frequency_bin)
               SELECT %s, rec.hash::BIGINT, rec.position, rec.f1
               FROM json_to_recordset(%s::json) AS rec (hash TEXT, position REAL, f1 SMALLINT)""",
            (sample_id, _fingerprint_payload(fingerprints)))
        cur.execute('DELETE FROM user_notification_audio_sample_candidate WHERE user_notification_audio_sample_id = %s',
                    (sample_id,))
        cur.execute(
            """INSERT INTO user_notification_audio_sample_fingerprint_meta
                 (user_notification_audio_sample_id, user_notification_audio_sample_fingerprint_count,
                  user_notification_audio_sample_fingerprint_version,
                  user_notification_audio_sample_fingerprint_extracted_at,
                  user_notification_audio_sample_fingerprint_matched_at)
               VALUES (%s, %s, %s, NOW(), NULL)
               ON CONFLICT (user_notification_audio_sample_id) DO UPDATE
                 SET user_notification_audio_sample_fingerprint_count = EXCLUDED.user_notification_audio_sample_fingerprint_count,
                     user_notification_audio_sample_fingerprint_version = EXCLUDED.user_notification_audio_sample_fingerprint_version,
                     user_notification_audio_sample_fingerprint_extracted_at = NOW(),
                     user_notification_audio_sample_fingerprint_matched_at = NULL""",
            (sample_id, len(fingerprints), version))
    conn.commit()


def delete_sample(conn, sample_id):
    """Forget a sample the backend no longer has (its user deleted it)."""
    with conn.cursor() as cur:
        for table in ('user_notification_audio_sample_candidate', 'user_notification_audio_sample_fingerprint',
                      'user_notification_audio_sample_fingerprint_meta'):
            cur.execute(f'DELETE FROM {table} WHERE user_notification_audio_sample_id = %s', (sample_id,))
    conn.commit()


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--setup', action='store_true', help='Create or update the schema (pause the analyser first)')
    args = ap.parse_args(argv)
    if not args.setup:
        ap.print_help()
        return 2
    from extraction import FINGERPRINTER_VERSION
    conn = connect(check_schema=False)
    print(f'Applying {SCHEMA_FILE} to {database_url()} (the covering index takes hours on a full copy)...',
          flush=True)
    setup(conn, FINGERPRINTER_VERSION)
    check_schema_version(conn)
    print('Done.')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except LocalFingerprintsError as error:
        print(error, file=sys.stderr)
        sys.exit(1)
