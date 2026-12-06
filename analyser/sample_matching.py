"""Match users' audio samples against previews in the local fingerprint
database, and upload the matches to production.

A Python twin of packages/back/routes/shared/db/fingerprint-matching.js (the
tempo-aware two-stage Panako matcher): both must reproduce
packages/back/test/fixtures/sample-matching/matcher-parity.json.

- Stage 1 keeps, per sample, the 100 previews sharing the most distinct hashes
  with it (ties: lower preview id), above the threshold ratio.
- Stage 2 scores each candidate by temporal coherence over a grid of tempo
  factors; the score is the largest number of matched pairs in one
  (tempo factor, offset bucket) cell.

The local database keeps each sample's candidates, so a pass over new previews
merges them in and gives exactly what a full match would. Matches are only
ever added in production.

    python sample_matching.py --pending      # match previews stored since the last pass
    python sample_matching.py --sample 14    # match one sample against every preview
    python sample_matching.py --all          # match every sample from scratch

Settings: SAMPLE_MATCH_DEFAULT_THRESHOLD (required), SAMPLE_MATCH_BUCKET_SECONDS
(0.5), SAMPLE_MATCH_PEAK_BUCKET_MIN (3), SAMPLE_MATCH_MAX_TEMPO_DEVIATION (0.08).
"""

import argparse
import datetime
import math
import os
import sys
from dataclasses import dataclass

import local_fingerprints

CANDIDATE_LIMIT = 100
RESULT_LIMIT = 10
# The finest tempo grid step (see tempoFactorGrid).
MIN_TEMPO_STEP = 0.0025
# Previews per Stage 1 query of a pass over new previews.
NEW_PREVIEW_CHUNK = 200
# Serialises candidate merges of one sample across processes.
LOCK_NAMESPACE = 731_244


class MatchingError(RuntimeError):
    pass


@dataclass(frozen=True)
class Settings:
    threshold: float
    bucket_seconds: float = 0.5
    peak_bucket_min: int = 3
    max_tempo_deviation: float = 0.08

    @classmethod
    def from_env(cls, env=None):
        env = os.environ if env is None else env
        threshold = env.get('SAMPLE_MATCH_DEFAULT_THRESHOLD')
        if threshold in (None, ''):
            raise MatchingError('SAMPLE_MATCH_DEFAULT_THRESHOLD must be set for sample matching '
                                '(production used 0.008); add it to analyser/.env')
        return cls(threshold=float(threshold),
                   bucket_seconds=float(env.get('SAMPLE_MATCH_BUCKET_SECONDS') or 0.5),
                   peak_bucket_min=int(env.get('SAMPLE_MATCH_PEAK_BUCKET_MIN') or 3),
                   max_tempo_deviation=float(env.get('SAMPLE_MATCH_MAX_TEMPO_DEVIATION') or 0.08))


def log(message):
    print(f"[{datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] {message}", flush=True)


def tempo_factor_grid(max_deviation, bucket_seconds, span_seconds):
    """Tempo factors to test, symmetric around and always including 1; equal
    to tempoFactorGrid in fingerprint-matching.js."""
    if not max_deviation or max_deviation <= 0:
        return [1.0]
    ideal_step = bucket_seconds / span_seconds if span_seconds > 0 else max_deviation
    step = min(max_deviation, max(MIN_TEMPO_STEP, ideal_step))
    steps_per_side = math.ceil(max_deviation / step - 1e-9)
    exact_step = max_deviation / steps_per_side
    # round(…, 6) is correctly rounded like JavaScript's toFixed(6).
    return [round(1 + i * exact_step, 6) for i in range(-steps_per_side, steps_per_side + 1)]


def sample_stats(cur, sample_id):
    cur.execute(
        """SELECT COUNT(DISTINCT user_notification_audio_sample_fingerprint_hash)::INTEGER
                , COALESCE(MAX(user_notification_audio_sample_fingerprint_position)
                             - MIN(user_notification_audio_sample_fingerprint_position), 0)::FLOAT
           FROM user_notification_audio_sample_fingerprint
           WHERE user_notification_audio_sample_id = %s""", (sample_id,))
    hash_count, span = cur.fetchone()
    return hash_count, span


def stage1_all(cur, sample_id, hash_count, settings):
    """Stage 1 over every preview: [(preview_id, matching_hashes)], best first."""
    cur.execute(
        """WITH sample_hashes AS (
             SELECT DISTINCT user_notification_audio_sample_fingerprint_hash AS hash
             FROM user_notification_audio_sample_fingerprint
             WHERE user_notification_audio_sample_id = %(sample_id)s
           )
           SELECT stpf.store__track_preview_id,
                  COUNT(DISTINCT stpf.store__track_preview_fingerprint_hash)::INTEGER AS matching_hashes
           FROM store__track_preview_fingerprint stpf
             INNER JOIN sample_hashes sh ON stpf.store__track_preview_fingerprint_hash = sh.hash
           GROUP BY stpf.store__track_preview_id
           HAVING COUNT(DISTINCT stpf.store__track_preview_fingerprint_hash)::FLOAT / %(hash_count)s >= %(threshold)s
           ORDER BY matching_hashes DESC, stpf.store__track_preview_id ASC
           LIMIT %(limit)s""",
        {'sample_id': sample_id, 'hash_count': hash_count, 'threshold': settings.threshold,
         'limit': CANDIDATE_LIMIT})
    return [tuple(row) for row in cur.fetchall()]


def stage1_previews(cur, preview_ids, settings):
    """Stage 1 of the given previews against every sample:
    {sample_id: [(preview_id, matching_hashes)]}, best first, at most 100 each.
    Reads the previews' rows by preview id, which is fast for a few hundred."""
    cur.execute(
        """WITH new_fingerprints AS MATERIALIZED (
             SELECT DISTINCT store__track_preview_id, store__track_preview_fingerprint_hash AS hash
             FROM store__track_preview_fingerprint
             WHERE store__track_preview_id = ANY (%(preview_ids)s)
           ),
           sample_hashes AS (
             SELECT DISTINCT user_notification_audio_sample_id, user_notification_audio_sample_fingerprint_hash AS hash
             FROM user_notification_audio_sample_fingerprint
           ),
           sample_hash_counts AS (
             SELECT user_notification_audio_sample_id, COUNT(*)::INTEGER AS hash_count
             FROM sample_hashes GROUP BY user_notification_audio_sample_id
           ),
           overlap AS (
             SELECT sh.user_notification_audio_sample_id, nf.store__track_preview_id,
                    COUNT(*)::INTEGER AS matching_hashes
             FROM new_fingerprints nf
               INNER JOIN sample_hashes sh ON sh.hash = nf.hash
             GROUP BY 1, 2
           ),
           ranked AS (
             SELECT o.*, ROW_NUMBER() OVER (PARTITION BY o.user_notification_audio_sample_id
                                            ORDER BY o.matching_hashes DESC, o.store__track_preview_id ASC) AS rank
             FROM overlap o
               INNER JOIN sample_hash_counts c USING (user_notification_audio_sample_id)
             WHERE o.matching_hashes::FLOAT / c.hash_count >= %(threshold)s
           )
           SELECT user_notification_audio_sample_id, store__track_preview_id, matching_hashes
           FROM ranked WHERE rank <= %(limit)s
           ORDER BY 1, matching_hashes DESC, store__track_preview_id ASC""",
        {'preview_ids': list(preview_ids), 'threshold': settings.threshold, 'limit': CANDIDATE_LIMIT})
    by_sample = {}
    for sample_id, preview_id, matching in cur.fetchall():
        by_sample.setdefault(sample_id, []).append((preview_id, matching))
    return by_sample


def stage2(cur, sample_id, preview_ids, grid, settings):
    """Stage 2 of the given candidates: {preview_id: (score, tempo_factor, offset_seconds)}.
    The SQL and tie-breaks are those of matchFingerprints."""
    cur.execute(
        """WITH sample_fingerprints AS MATERIALIZED (
             SELECT user_notification_audio_sample_fingerprint_hash AS hash
                  , user_notification_audio_sample_fingerprint_position AS position
             FROM user_notification_audio_sample_fingerprint
             WHERE user_notification_audio_sample_id = %(sample_id)s
           ),
           matched_positions AS (
             SELECT pf.store__track_preview_id,
                    sf.position AS sample_position,
                    pf.store__track_preview_fingerprint_position AS preview_position
             FROM store__track_preview_fingerprint pf
               INNER JOIN sample_fingerprints sf ON sf.hash = pf.store__track_preview_fingerprint_hash
             WHERE pf.store__track_preview_id = ANY (%(preview_ids)s)
           ),
           bucket_counts AS (
             SELECT mp.store__track_preview_id,
                    g.tempo_factor,
                    ROUND((mp.preview_position - g.tempo_factor * mp.sample_position) / %(bucket)s::FLOAT) AS offset_bucket,
                    COUNT(*)::INTEGER AS bucket_count
             FROM matched_positions mp
               CROSS JOIN unnest(%(grid)s::FLOAT8[]) AS g (tempo_factor)
             GROUP BY 1, 2, 3
           )
           SELECT DISTINCT ON (store__track_preview_id)
                  store__track_preview_id, bucket_count, tempo_factor::FLOAT,
                  (offset_bucket * %(bucket)s::FLOAT)::FLOAT
           FROM bucket_counts
           ORDER BY store__track_preview_id, bucket_count DESC, ABS(tempo_factor - 1) ASC, offset_bucket ASC""",
        {'sample_id': sample_id, 'preview_ids': list(preview_ids), 'grid': list(grid),
         'bucket': settings.bucket_seconds})
    return {preview_id: (score, tempo, offset) for preview_id, score, tempo, offset in cur.fetchall()}


def merge_candidates(conn, sample_id, candidates, settings):
    """Merge Stage 1 candidates into the sample's set, keep the best 100,
    score the new ones. Returns True when a new candidate was kept. Holds a
    per-sample lock, so full and incremental passes can run side by side."""
    if not candidates:
        return False
    with conn.cursor() as cur:
        cur.execute('SELECT pg_advisory_xact_lock(%s, %s)', (LOCK_NAMESPACE, sample_id))
        cur.execute(
            """INSERT INTO user_notification_audio_sample_candidate
                 (user_notification_audio_sample_id, store__track_preview_id,
                  user_notification_audio_sample_candidate_matching_hashes)
               SELECT %s, rec.preview_id, rec.matching_hashes
               FROM unnest(%s::INTEGER[], %s::INTEGER[]) AS rec (preview_id, matching_hashes)
               ON CONFLICT DO NOTHING""",
            (sample_id, [p for p, _ in candidates], [m for _, m in candidates]))
        cur.execute(
            """DELETE FROM user_notification_audio_sample_candidate c
               WHERE c.user_notification_audio_sample_id = %(sample_id)s
                 AND c.store__track_preview_id NOT IN (
                   SELECT store__track_preview_id FROM user_notification_audio_sample_candidate
                   WHERE user_notification_audio_sample_id = %(sample_id)s
                   ORDER BY user_notification_audio_sample_candidate_matching_hashes DESC, store__track_preview_id ASC
                   LIMIT %(limit)s)""",
            {'sample_id': sample_id, 'limit': CANDIDATE_LIMIT})
        cur.execute(
            """SELECT store__track_preview_id FROM user_notification_audio_sample_candidate
               WHERE user_notification_audio_sample_id = %s AND user_notification_audio_sample_candidate_score IS NULL""",
            (sample_id,))
        unscored = [row[0] for row in cur.fetchall()]
        if unscored:
            hash_count, span = sample_stats(cur, sample_id)
            grid = tempo_factor_grid(settings.max_tempo_deviation, settings.bucket_seconds, span)
            scores = stage2(cur, sample_id, unscored, grid, settings)
            cur.execute(
                """UPDATE user_notification_audio_sample_candidate c
                   SET user_notification_audio_sample_candidate_score = rec.score,
                       user_notification_audio_sample_candidate_tempo_factor = rec.tempo_factor,
                       user_notification_audio_sample_candidate_offset_seconds = rec.offset_seconds
                   FROM unnest(%s::INTEGER[], %s::INTEGER[], %s::FLOAT8[], %s::FLOAT8[])
                          AS rec (preview_id, score, tempo_factor, offset_seconds)
                   WHERE c.user_notification_audio_sample_id = %s AND c.store__track_preview_id = rec.preview_id""",
                ([p for p in unscored], [scores.get(p, (0, 1.0, 0.0))[0] for p in unscored],
                 [scores.get(p, (0, 1.0, 0.0))[1] for p in unscored],
                 [scores.get(p, (0, 1.0, 0.0))[2] for p in unscored], sample_id))
            cur.execute(
                """UPDATE user_notification_audio_sample_fingerprint_meta
                   SET user_notification_audio_sample_fingerprint_results_pending = TRUE
                   WHERE user_notification_audio_sample_id = %s""", (sample_id,))
    conn.commit()
    return bool(unscored)


def results(cur, sample_id, settings):
    """The sample's matches as the full matcher returns them: candidates whose
    peak reaches the minimum, best first, at most 10."""
    cur.execute(
        """SELECT store__track_preview_id, user_notification_audio_sample_candidate_score,
                  user_notification_audio_sample_candidate_matching_hashes,
                  user_notification_audio_sample_candidate_tempo_factor,
                  user_notification_audio_sample_candidate_offset_seconds
           FROM user_notification_audio_sample_candidate
           WHERE user_notification_audio_sample_id = %s
             AND user_notification_audio_sample_candidate_score >= %s
           ORDER BY user_notification_audio_sample_candidate_score DESC,
                    user_notification_audio_sample_candidate_matching_hashes DESC,
                    store__track_preview_id ASC
           LIMIT %s""", (sample_id, settings.peak_bucket_min, RESULT_LIMIT))
    return [{'preview_id': p, 'score': s, 'matching_hashes': m, 'tempo_factor': t, 'offset_seconds': o}
            for p, s, m, t, o in cur.fetchall()]


def _log_sample(cur, sample_id, settings, hash_count=None):
    if hash_count is None:
        hash_count, _ = sample_stats(cur, sample_id)
    cur.execute('SELECT COUNT(*) FROM user_notification_audio_sample_candidate WHERE user_notification_audio_sample_id = %s',
                (sample_id,))
    candidate_count = cur.fetchone()[0]
    rows = results(cur, sample_id, settings)
    top = rows[0] if rows else None
    log(f"sample {sample_id}: threshold {settings.threshold}, {hash_count} sample hashes, "
        f"{candidate_count} candidates, top score {top['score'] if top else None}, "
        f"top preview {top['preview_id'] if top else None}")


def match_sample(conn, sample_id, settings):
    """Match one sample against every preview (merging into its candidates)."""
    with conn.cursor() as cur:
        hash_count, _ = sample_stats(cur, sample_id)
        candidates = stage1_all(cur, sample_id, hash_count, settings) if hash_count else []
    conn.commit()
    merge_candidates(conn, sample_id, candidates, settings)
    with conn.cursor() as cur:
        cur.execute(
            """UPDATE user_notification_audio_sample_fingerprint_meta
               SET user_notification_audio_sample_fingerprint_matched_at = NOW()
               WHERE user_notification_audio_sample_id = %s""", (sample_id,))
        _log_sample(cur, sample_id, settings, hash_count)
    conn.commit()


def unmatched_previews(cur):
    cur.execute(
        """SELECT store__track_preview_id FROM store__track_preview_fingerprint_meta
           WHERE store__track_preview_fingerprint_matched_at IS NULL
           ORDER BY store__track_preview_id""")
    return [row[0] for row in cur.fetchall()]


def match_new_previews(conn, settings):
    """Match the previews stored since the last pass against every sample.
    Returns how many previews were matched."""
    with conn.cursor() as cur:
        preview_ids = unmatched_previews(cur)
    conn.commit()
    changed = set()
    for start in range(0, len(preview_ids), NEW_PREVIEW_CHUNK):
        chunk = preview_ids[start:start + NEW_PREVIEW_CHUNK]
        with conn.cursor() as cur:
            by_sample = stage1_previews(cur, chunk, settings)
        conn.commit()
        for sample_id, candidates in by_sample.items():
            if merge_candidates(conn, sample_id, candidates, settings):
                changed.add(sample_id)
        with conn.cursor() as cur:
            cur.execute(
                """UPDATE store__track_preview_fingerprint_meta
                   SET store__track_preview_fingerprint_matched_at = NOW()
                   WHERE store__track_preview_id = ANY (%s)""", (chunk,))
        conn.commit()
    if changed:
        with conn.cursor() as cur:
            for sample_id in sorted(changed):
                _log_sample(cur, sample_id, settings)
        conn.commit()
    return len(preview_ids)


def post_matches(sample_id, payload):
    """POST a sample's matches to production; returns the HTTP status."""
    import requests
    from auth import auth_header, get_api_url
    res = requests.post(f'{get_api_url()}/admin/exact-match/audio-samples/{sample_id}/matches',
                        headers=auth_header(), json=payload, timeout=60)
    if res.status_code not in (200, 404):
        raise MatchingError(f'Uploading matches of sample {sample_id} failed: {res.status_code} {res.text[:200]}')
    return res.status_code


def upload_pending(conn, settings, post=post_matches):
    """Upload the results of every sample whose results changed. Adding is
    idempotent in production, so an interrupted upload is simply repeated.
    A sample production no longer has is deleted here. Returns the count."""
    with conn.cursor() as cur:
        cur.execute(
            """SELECT user_notification_audio_sample_id FROM user_notification_audio_sample_fingerprint_meta
               WHERE user_notification_audio_sample_fingerprint_results_pending ORDER BY 1""")
        pending = [row[0] for row in cur.fetchall()]
        uploaded = 0
        for sample_id in pending:
            rows = results(cur, sample_id, settings)
            payload = {'matches': [{'preview_id': r['preview_id'], 'score': r['score'],
                                    'offset_seconds': r['offset_seconds'], 'tempo_factor': r['tempo_factor']}
                                   for r in rows],
                       'threshold': settings.threshold, 'bucket_seconds': settings.bucket_seconds}
            status = post(sample_id, payload)
            if status == 404:
                log(f'sample {sample_id} no longer exists in production; deleting it locally')
                conn.commit()
                local_fingerprints.delete_sample(conn, sample_id)
                continue
            cur.execute(
                """UPDATE user_notification_audio_sample_fingerprint_meta
                   SET user_notification_audio_sample_fingerprint_results_pending = FALSE
                   WHERE user_notification_audio_sample_id = %s""", (sample_id,))
            conn.commit()
            uploaded += 1
    conn.commit()
    return uploaded


def match_all(conn, settings):
    """Clear every sample's candidates and match all samples in full. The
    previews present now are marked matched first: the full matches that follow
    read them, and previews stored meanwhile stay for the next pass."""
    with conn.cursor() as cur:
        cur.execute(
            """UPDATE store__track_preview_fingerprint_meta SET store__track_preview_fingerprint_matched_at = NOW()
               WHERE store__track_preview_fingerprint_matched_at IS NULL""")
        cur.execute('DELETE FROM user_notification_audio_sample_candidate')
        cur.execute('SELECT user_notification_audio_sample_id FROM user_notification_audio_sample_fingerprint_meta ORDER BY 1')
        sample_ids = [row[0] for row in cur.fetchall()]
    conn.commit()
    for sample_id in sample_ids:
        match_sample(conn, sample_id, settings)
    return sample_ids


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    group = ap.add_mutually_exclusive_group(required=True)
    group.add_argument('--pending', action='store_true', help='Match previews stored since the last pass')
    group.add_argument('--sample', type=int, metavar='ID', help='Match one sample against every preview')
    group.add_argument('--all', action='store_true', help='Clear all candidates and match every sample in full')
    ap.add_argument('--no-upload', action='store_true', help='Match locally only; upload on a later run')
    args = ap.parse_args(argv)

    from dotenv import load_dotenv
    load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), '.env'))
    settings = Settings.from_env()
    conn = local_fingerprints.connect()
    try:
        if args.pending:
            log(f'matched {match_new_previews(conn, settings)} new previews')
        elif args.sample is not None:
            match_sample(conn, args.sample, settings)
            with conn.cursor() as cur:
                cur.execute(
                    """UPDATE user_notification_audio_sample_fingerprint_meta
                       SET user_notification_audio_sample_fingerprint_results_pending = TRUE
                       WHERE user_notification_audio_sample_id = %s""", (args.sample,))
            conn.commit()
        else:
            log(f'matched {len(match_all(conn, settings))} samples in full')
        if not args.no_upload:
            log(f'uploaded the matches of {upload_pending(conn, settings)} samples')
    finally:
        conn.close()
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (MatchingError, local_fingerprints.LocalFingerprintsError) as error:
        print(error, file=sys.stderr)
        sys.exit(1)
