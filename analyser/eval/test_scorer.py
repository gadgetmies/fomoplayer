"""Unit tests for `analyser/eval/scorer.py`, plus parity tests against the
analyser's matcher (`analyser/sample_matching.py`).

Run unit tests:

    cd analyser
    python -m pytest eval/test_scorer.py

Run the parity test on real pairs in the local fingerprint database
(LOCAL_FINGERPRINT_DATABASE_URL, default port 55451):

    EVAL_PARITY_PAIRS="14:123456,15:234567" \\
    python -m pytest eval/test_scorer.py::test_parity_on_the_local_fingerprint_database

That test is skipped when `EVAL_PARITY_PAIRS` is unset; the synthetic parity
test runs whenever a Postgres is available.
"""

import os
import sys

import pytest

# Allow running both as `python -m pytest analyser/eval/test_scorer.py`
# (from repo root, package import) and as
# `python -m pytest eval/test_scorer.py` (from analyser/, sibling import).
try:
    from analyser.eval.scorer import (
        DEFAULT_SECONDS_PER_BLOCK,
        stage1_filter,
        stage2_score,
    )
    from analyser.eval import extraction as eval_extraction
except ImportError:  # pragma: no cover - import-path shim
    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    from eval.scorer import (  # type: ignore[no-redef]
        DEFAULT_SECONDS_PER_BLOCK,
        stage1_filter,
        stage2_score,
    )
    from eval import extraction as eval_extraction  # type: ignore[no-redef]


# ---------- Stage 1 -----------------------------------------------------


def test_stage1_filter_includes_candidate_at_exact_threshold():
    # Boundary inclusion: overlap exactly equal to threshold passes.
    result = stage1_filter({1, 2, 3, 4}, {10: {1, 2}}, 0.5)
    assert result == [10]


def test_stage1_filter_excludes_candidate_below_threshold():
    # Just below threshold: 1/4 = 0.25 < 0.26.
    result = stage1_filter({1, 2, 3, 4}, {10: {1}}, 0.26)
    assert result == []


def test_stage1_filter_returns_all_passing_candidates():
    result = stage1_filter(
        {1, 2, 3, 4},
        {10: {1, 2}, 20: {1, 2, 3}, 30: {99}},
        0.5,
    )
    assert sorted(result) == [10, 20]


def test_stage1_filter_empty_sample_returns_empty():
    # No hashes in the sample → no meaningful ratio; spec implies empty.
    result = stage1_filter(set(), {10: {1, 2}}, 0.0)
    assert result == []


def test_stage1_filter_empty_intersection_excluded():
    result = stage1_filter({1, 2, 3}, {10: {99, 100}}, 0.0001)
    assert result == []


def test_stage1_filter_threshold_zero_includes_overlapping():
    # Threshold 0 means "any non-zero overlap passes".
    result = stage1_filter(
        {1, 2, 3},
        {10: {1}, 20: {99}},
        0.0,
    )
    assert result == [10, 20]


# ---------- Stage 2 -----------------------------------------------------


def test_stage2_score_returns_zero_when_no_shared_hashes():
    sample = [(1, 0), (2, 10)]
    preview = [(99, 0), (100, 5)]
    assert stage2_score(sample, preview, bucket_seconds=0.1) == 0


def test_stage2_score_returns_peak_bucket_count():
    # All three matches share Δt=5 blocks → one bucket, count 3.
    sample = [(1, 0), (2, 10), (3, 20)]
    preview = [(1, 5), (2, 15), (3, 25)]
    score = stage2_score(sample, preview, bucket_seconds=0.1)
    assert score == 3


def test_stage2_score_dominant_bucket_wins():
    # Two matches at Δt=5 blocks, one at Δt=100 blocks → peak count 2.
    sample = [(1, 0), (2, 10), (3, 20)]
    preview = [(1, 5), (2, 15), (3, 120)]
    score = stage2_score(sample, preview, bucket_seconds=0.1)
    assert score == 2


def test_stage2_score_design_md_synthetic_example():
    # From design.md Scenario: two of three matches share the same Δt.
    sample = [(1, 0), (2, 10), (3, 20)]
    preview = [(1, 5), (2, 15), (3, 30)]
    score = stage2_score(
        sample,
        preview,
        bucket_seconds=0.1,
        seconds_per_block=DEFAULT_SECONDS_PER_BLOCK,
    )
    # Δt blocks: 5, 5, 10 → Δt sec: 0.04, 0.04, 0.08
    # Buckets at 0.1s: 0, 0, 0.1 (0.04 rounds to 0; 0.08 rounds to 0.1).
    # Wait: round(0.08/0.1)*0.1 = round(0.8)*0.1 = 1*0.1 = 0.1. So {0:2, 0.1:1}.
    assert score == 2


def test_stage2_score_handles_multi_position_per_hash():
    # Same hash appears at multiple positions in both sample and preview.
    # Cross-join produces 4 pairs; only some share Δt.
    sample = [(1, 0), (1, 100)]
    preview = [(1, 5), (1, 105)]
    # Pairs: (0,5)→Δt=5, (0,105)→Δt=105, (100,5)→Δt=-95, (100,105)→Δt=5.
    # Buckets at 0.05s with seconds_per_block=128/16000≈0.008:
    #   Δt=5 → 0.04 sec → bucket round(0.04/0.05)*0.05 = round(0.8)*0.05 = 0.05
    #   Δt=5 → same bucket 0.05
    #   Δt=-95 and Δt=105 → other buckets.
    # Peak bucket count = 2.
    score = stage2_score(sample, preview, bucket_seconds=0.05)
    assert score == 2


def test_stage2_score_with_seconds_per_block_one_treats_t_as_seconds():
    # Positions already in seconds → pass seconds_per_block=1.0.
    sample = [(1, 0.0), (2, 1.0), (3, 2.0)]
    preview = [(1, 0.5), (2, 1.5), (3, 2.5)]
    # Δt = 0.5 for all three → one bucket, count 3.
    score = stage2_score(
        sample,
        preview,
        bucket_seconds=0.1,
        seconds_per_block=1.0,
    )
    assert score == 3


def test_stage2_score_bucket_rounding_at_seconds_per_block_granularity():
    # Δt of exactly one block at default seconds_per_block:
    #   1 block * (128/16000) = 0.008 sec.
    # With bucket_seconds=0.05, round(0.008/0.05)=round(0.16)=0 → bucket 0.
    sample = [(1, 0)]
    preview = [(1, 1)]
    score = stage2_score(sample, preview, bucket_seconds=0.05)
    assert score == 1


def test_stage2_score_rejects_zero_bucket_seconds():
    with pytest.raises(ValueError):
        stage2_score([(1, 0)], [(1, 0)], bucket_seconds=0)


# ---------- Extraction cache --------------------------------------------


def _make_fake_audio(tmpdir, name="fixture.wav", content=b"fake-audio-bytes"):
    path = os.path.join(tmpdir, name)
    with open(path, "wb") as f:
        f.write(content)
    return path


def test_extract_cache_hit_on_second_call(tmp_path, monkeypatch):
    fake_path = _make_fake_audio(str(tmp_path))
    cache_dir = str(tmp_path / "cache")

    extract_call_count = {"n": 0}

    def fake_extract_panako(audio_path):
        extract_call_count["n"] += 1
        return [{"hash": 42, "position": 0.5, "f1": 100}]

    monkeypatch.setattr(
        eval_extraction, "extract_panako_fingerprints", fake_extract_panako
    )
    # Skip the real download/conversion — point straight at the fixture.
    monkeypatch.setattr(eval_extraction, "_download", lambda url, dd: fake_path)
    monkeypatch.setattr(eval_extraction, "_ensure_wav", lambda p, dd: p)

    first = eval_extraction.extract("https://fixture.invalid/a.wav", cache_dir=cache_dir)
    second = eval_extraction.extract("https://fixture.invalid/a.wav", cache_dir=cache_dir)

    assert first == second
    assert first == [(42, 0.5)]
    assert extract_call_count["n"] == 1, "second call should hit cache"


def test_extract_uncached_runs_panako_every_call(tmp_path, monkeypatch):
    fake_path = _make_fake_audio(str(tmp_path))

    extract_call_count = {"n": 0}

    def fake_extract_panako(audio_path):
        extract_call_count["n"] += 1
        return [{"hash": 7, "position": 0.1, "f1": 1}]

    monkeypatch.setattr(
        eval_extraction, "extract_panako_fingerprints", fake_extract_panako
    )
    monkeypatch.setattr(eval_extraction, "_download", lambda url, dd: fake_path)
    monkeypatch.setattr(eval_extraction, "_ensure_wav", lambda p, dd: p)

    eval_extraction.extract("https://fixture.invalid/a.wav")
    eval_extraction.extract("https://fixture.invalid/a.wav")
    assert extract_call_count["n"] == 2


def test_extract_cache_invalidates_when_panako_args_change(tmp_path, monkeypatch):
    fake_path = _make_fake_audio(str(tmp_path))
    cache_dir = str(tmp_path / "cache")

    extract_call_count = {"n": 0}

    def fake_extract_panako(audio_path):
        extract_call_count["n"] += 1
        return [{"hash": 1, "position": 0.0, "f1": 0}]

    monkeypatch.setattr(
        eval_extraction, "extract_panako_fingerprints", fake_extract_panako
    )
    monkeypatch.setattr(eval_extraction, "_download", lambda url, dd: fake_path)
    monkeypatch.setattr(eval_extraction, "_ensure_wav", lambda p, dd: p)

    # First call — populates cache with the current panako args.
    eval_extraction.extract("https://fixture.invalid/a.wav", cache_dir=cache_dir)
    assert extract_call_count["n"] == 1

    # Pretend the panako CLI args changed (e.g. STRATEGY=OLAF).
    monkeypatch.setattr(
        eval_extraction,
        "PANAKO_CONFIG_ARGS",
        ("STRATEGY=OLAF", "PANAKO_STORAGE=FILE"),
    )

    # Second call should miss the cache because the args-hash differs.
    eval_extraction.extract("https://fixture.invalid/a.wav", cache_dir=cache_dir)
    assert extract_call_count["n"] == 2, "args change must invalidate cache"


# ---------- Parity test (manual) ----------------------------------------


def _parse_parity_pairs(raw):
    pairs = []
    for token in raw.split(','):
        token = token.strip()
        if not token:
            continue
        sample_str, preview_str = token.split(':')
        pairs.append((int(sample_str), int(preview_str)))
    return pairs


def _local_fingerprints(cur, table, id_column, item_id):
    prefix = table
    cur.execute(f"SELECT {prefix}_hash, {prefix}_position FROM {table} WHERE {id_column} = %s", (item_id,))
    return [(int(h), float(p)) for h, p in cur.fetchall()]


def _parity_failures(conn, pairs, bucket_seconds):
    """Compare the eval scorer with the analyser's matcher
    (`analyser/sample_matching.py`, the production matcher's Python copy) on
    (sample, preview) pairs in a local fingerprint database. The eval scorer
    has no tempo search, so Stage 2 is compared at tempo factor 1."""
    import sample_matching

    settings = sample_matching.Settings(threshold=0.0, bucket_seconds=bucket_seconds)
    failures = []
    with conn.cursor() as cur:
        for sample_id, preview_id in pairs:
            sample_fps = _local_fingerprints(cur, 'user_notification_audio_sample_fingerprint',
                                             'user_notification_audio_sample_id', sample_id)
            preview_fps = _local_fingerprints(cur, 'store__track_preview_fingerprint',
                                              'store__track_preview_id', preview_id)
            # Positions are stored in seconds (see analyser/extraction.py).
            local_score = stage2_score(sample_fps, preview_fps, bucket_seconds=bucket_seconds,
                                       seconds_per_block=1.0)
            matched = sample_matching.stage2(cur, sample_id, [preview_id], [1.0], settings)
            matcher_score = matched[preview_id][0] if preview_id in matched else 0
            if local_score != matcher_score:
                failures.append(f"sample={sample_id} preview={preview_id}: "
                                f"eval Stage 2={local_score} matcher={matcher_score}")
            sample_hashes = {h for h, _ in sample_fps}
            preview_hashes = {h for h, _ in preview_fps}
            in_stage1 = stage1_filter(sample_hashes, {preview_id: preview_hashes}, 0.0) == [preview_id]
            if in_stage1 != bool(sample_hashes & preview_hashes):
                failures.append(f"sample={sample_id} preview={preview_id}: Stage 1 disagrees")
    conn.commit()
    return failures


def test_parity_with_the_analyser_matcher_on_synthetic_fingerprints():
    import random

    import local_db_testing
    import local_fingerprints

    if local_db_testing.server_url() is None:
        pytest.skip('no Postgres for the local fingerprint database')
    rng = random.Random(7)
    local = local_db_testing.LocalSchema()
    try:
        # Positions on a 0.01 s grid and a 0.5 s bucket keep every offset off
        # the half-bucket boundaries, where Python and SQL round differently.
        sample = [{'hash': rng.randrange(500), 'position': round(rng.uniform(0, 20), 2) + 0.003, 'f1': 0}
                  for _ in range(300)]
        pairs = []
        for preview_id, shift in ((1, 3.0), (2, 11.0), (3, None)):
            fps = ([{'hash': f['hash'], 'position': f['position'] + shift, 'f1': 0} for f in sample[:200]]
                   if shift is not None else [])
            fps += [{'hash': rng.randrange(500), 'position': round(rng.uniform(0, 30), 2), 'f1': 0}
                    for _ in range(400)]
            local_fingerprints.store_preview(local.conn, {'id': preview_id, 'store__track_id': preview_id,
                                                          'track_id': preview_id, 'store_id': 1}, fps, 'test')
            pairs.append((10, preview_id))
        local_fingerprints.store_sample(local.conn, 10, sample, 'test')
        assert _parity_failures(local.conn, pairs, 0.5) == []
    finally:
        local.close()


@pytest.mark.skipif(
    'EVAL_PARITY_PAIRS' not in os.environ,
    reason=(
        "Parity test against the real local fingerprint database. Set "
        "EVAL_PARITY_PAIRS='sampleId:previewId,sampleId:previewId,...' to run."
    ),
)
def test_parity_on_the_local_fingerprint_database():
    import local_fingerprints

    pairs = _parse_parity_pairs(os.environ['EVAL_PARITY_PAIRS'])
    bucket_seconds = float(os.environ.get('EVAL_PARITY_BUCKET_SECONDS', '0.5'))
    conn = local_fingerprints.connect()
    try:
        failures = _parity_failures(conn, pairs, bucket_seconds)
    finally:
        conn.close()
    assert not failures, "Eval scorer drifted from the analyser matcher:\n  " + "\n  ".join(failures)
