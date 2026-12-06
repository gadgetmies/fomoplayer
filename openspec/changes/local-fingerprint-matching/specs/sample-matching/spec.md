## MODIFIED Requirements

### Requirement: Fixture pairs from analyser/data MUST be returned as rank-1 matches

Both matchers MUST surface (the JavaScript `matchFingerprints` and the
Python `analyser/sample_matching.py`) the binding positive previews
listed below when seeded with fingerprints extracted offline from the
six fixture files in `analyser/data/`
(`mantra_full.mp3`, `mantra_preview.mp3`, `mantra_rec.mp3`,
`serious_sound_full.mp3`, `serious_sound_preview.mp3`,
`serious_sound_rec.wav`), and MUST rank them in the order shown — all
at scores ≥ the configured default threshold (0.008). Diagnostics
(captured in the archived change `2026-05-24-fix-sample-matching`'s
`design.md` Decision 0) showed that `mantra_rec` is a time-stretched
recording of `mantra_full` (not `mantra_preview`); the binding pairs
below reflect that.

Required ranks:

- `mantra_rec` → `mantra_full` (rank 1, ratio ≈ 0.118),
  `mantra_preview` (rank 2, ratio ≈ 0.013).
- `serious_sound_rec` → `serious_sound_full` (rank 1, ratio ≈ 0.226),
  `serious_sound_preview` (rank 2, ratio ≈ 0.144).
- `mantra_full` → `mantra_preview` (rank 1, ratio ≈ 0.246).
- `serious_sound_full` → `serious_sound_preview` (rank 1,
  ratio ≈ 0.196).

For any cross-group sample/candidate pair (any `mantra_*` sample paired
with any `serious_sound_*` candidate, or vice versa),
neither matcher MUST return the cross-group candidate
above the configured default threshold. (Cross-group ratios in the
diagnostics are all ≤ 0.005, below the 0.008 default.)

#### Scenario: mantra_rec sample returns mantra_full at rank 1, mantra_preview at rank 2

- **WHEN** the DB is seeded with fingerprints extracted from
  `analyser/data/mantra_full.mp3`, `analyser/data/mantra_preview.mp3`,
  and `analyser/data/mantra_rec.mp3`, and
  the sample is matched with the configured default threshold
- **THEN** the returned rows include the mantra_full preview at
  rank 1 with score ≥ 0.008 and the mantra_preview preview at rank 2
  with score ≥ 0.008

#### Scenario: serious_sound_rec sample returns serious_sound_full and serious_sound_preview as the top 2

- **WHEN** the DB is seeded with fingerprints extracted from
  `serious_sound_full.mp3`, `serious_sound_preview.mp3`, and
  `serious_sound_rec.wav`, and the sample is matched with the configured default threshold
- **THEN** the returned rows include the serious_sound_full and
  serious_sound_preview previews at ranks 1 and 2 (in either order —
  both are correct candidates for the same track, and which wins
  flips with `SAMPLE_MATCH_BUCKET_SECONDS`), each with score ≥ 0.008

#### Scenario: Cross-group pairing does not surface above threshold

- **WHEN** the DB is seeded with fingerprints from `mantra_rec.mp3`
  and `serious_sound_preview.mp3` (no shared content) and
  the sample is matched with the configured default threshold
- **THEN** the call either returns zero rows, OR returns the
  serious_sound_preview row at a score below the configured
  threshold

### Requirement: When the scoring-stage fix lands, the matcher MUST use temporal-coherence rescoring

Both matchers MUST run a two-stage pipeline (JavaScript
`matchFingerprints` and Python `analyser/sample_matching.py`) whenever the
scoring-stage fix is the one taken (Decision 0 = scoring in the
archived change `2026-05-24-fix-sample-matching`'s `design.md`). If
Decision 0 selects extraction or upload, this requirement is
documented as "not applicable" and the corresponding scenarios are
omitted.

The two stages MUST be:

1. Candidate selection by distinct-hash overlap above
   `SAMPLE_MATCH_DEFAULT_THRESHOLD`, keeping the top 100 by matching hashes
   descending, ties broken by preview id ascending.
2. Tempo-aware temporal-coherence rescoring per candidate: for each
   tempo factor `a` in a grid spanning
   `[1 − SAMPLE_MATCH_MAX_TEMPO_DEVIATION, 1 + SAMPLE_MATCH_MAX_TEMPO_DEVIATION]`
   (default deviation 0.08; the grid MUST contain `a = 1`) and each
   matched `(hash, position_sample, position_preview)` row, compute
   `b = position_preview − a · position_sample`, bucket `b` by
   `SAMPLE_MATCH_BUCKET_SECONDS` (default 0.5 s), and take the count
   of the peak `(a, b)` bucket as the candidate's final score. The grid
   step MUST be no coarser than `bucket / span` (span = the sample's
   fingerprint time span) and no finer than 0.0025. The 0.5 s default
   absorbs acoustic-capture clock drift that splits a true peak across
   neighbouring buckets at 0.05 s (production validation 2026-10-11:
   the serious_sound_rec ↔ correct-preview peak rises 8 → 29 at 0.5 s
   while the noise floor stays ≤ 4).

Candidates MUST be ranked by Stage 2's peak-bucket count, not by
Stage 1's overlap, then by matching hashes descending and preview id
ascending. A candidate whose Stage 2 peak bucket count is
below `SAMPLE_MATCH_PEAK_BUCKET_MIN` (default 3) MUST be dropped from
the returned set. The default floor exists to keep peak-count-1/2
noise rows out of the persisted match set while retaining the weakest
known-genuine fixture pair (mantra_rec ↔ mantra_preview, peak 4 at
0.5 s buckets). Each returned row MUST include the peak's tempo factor
(`peak_tempo_factor`) and offset (`peak_offset_seconds`). With
`SAMPLE_MATCH_MAX_TEMPO_DEVIATION=0` the grid MUST be `{1}` and the
scores MUST equal the pre-change slope-1 scorer.

#### Scenario: Stage 2 peak bucket count is the returned score

- **WHEN** the matcher runs against a sample with K matching hashes
  to candidate preview P, of which J fall in the dominant `(a, b)` bucket
- **THEN** the returned row for P has `match_score = J` and the
  rows are ordered by `match_score DESC`

#### Scenario: Sub-threshold peak bucket drops the candidate

- **WHEN** `SAMPLE_MATCH_PEAK_BUCKET_MIN=5` and a candidate's peak
  bucket count is `3`
- **THEN** the candidate is not present in the returned rows

#### Scenario: Time-stretched sample matches at its tempo factor

- **WHEN** a sample's positions are the preview's positions divided by
  1.06 (the sample plays 6 % faster) and the matcher runs with the
  default deviation
- **THEN** the preview is returned with a peak count of at least 95 % of
  the unstretched sample's and `peak_tempo_factor` within 0.005 of 1.06

#### Scenario: Zero deviation reproduces the slope-1 scorer

- **WHEN** `SAMPLE_MATCH_MAX_TEMPO_DEVIATION=0`
- **THEN** every returned row has `peak_tempo_factor = 1` and the same
  `match_score` as bucketing `position_preview − position_sample`

#### Scenario: Ties at the candidate cut are broken by preview id

- **WHEN** the 100th and 101st candidates have the same number of matching hashes
- **THEN** the one with the lower preview id is kept, in both matchers

## REMOVED Requirements

### Requirement: Backend diagnostics endpoint MUST report fingerprint statistics for a (sampleId, previewId) pair

**Reason**: The endpoint reads the production fingerprint tables, which are dropped.
**Migration**: `analyser/debug_match.py` reports the same statistics for local audio files; for stored fingerprints, query the local fingerprint database.

### Requirement: `findExactMatchForSample` MUST emit one structured log line per invocation

**Reason**: `findExactMatchForSample` is removed; matching runs in the analyser.
**Migration**: `analyser/sample_matching.py` logs one line per matched sample (local-sample-matching capability).

### Requirement: The default sample-match threshold MUST come from configuration, not source

**Reason**: The backend no longer matches, so it no longer reads `SAMPLE_MATCH_*`.
**Migration**: The analyser reads `SAMPLE_MATCH_DEFAULT_THRESHOLD` (required) and the other settings from its environment (local-sample-matching capability).
