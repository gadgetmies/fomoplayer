## Why

Preview fingerprints are 95 % of the production database (870 million rows,
54 GB, about $8 a month of Railway volume) and their inserts are the slowest
step of analysis, yet production uses them only to match users' audio samples
against previews. Nothing re-matches samples automatically today, so new
previews are never matched. The approved design
(`docs/superpowers/specs/2026-12-03-local-fingerprint-matching-design.md`)
moves fingerprint storage and sample matching to the analyser machine and
leaves production only the results.

## What Changes

- The analyser stores preview and sample fingerprints in a local Postgres
  database (the full copy already on the DJ drive) and no longer uploads them.
- Production records only that a preview or sample was fingerprinted, and by
  which fingerprinter version. **BREAKING** for the analyser–backend API: the
  fingerprint record endpoints take `{ id, version }` instead of fingerprint
  rows, and the fingerprint count columns become version columns.
- A Python port of the tempo-aware two-stage matcher runs against the local
  database: new previews against all samples after each batch, and a new
  sample against all previews. Incremental passes give the same result as a
  full match, because the local database keeps each sample's candidates.
- Matches are uploaded to a new add-only endpoint: new pairs are inserted with
  a notification event, existing pairs are updated, nothing is deleted.
- **BREAKING** (admin API only, no front-end user): removed
  `GET /api/admin/exact-match/audio-samples/:sampleId/match`,
  `GET /api/admin/exact-match/diagnostics`,
  `POST /api/admin/exact-match/audio-samples/matches` (server-side bulk
  scoring), `findExactMatchForSample`, the backend `SAMPLE_MATCH_*` settings,
  `scripts/rescore-sample-matches.sql`, and the fingerprint tables in the
  user-query allowlist.
- Both matchers (JavaScript, kept for the DJ-set tools; Python) break ties at
  the 100-candidate cut by preview id; a parity test keeps them equal.
- The DJ-set tracklist builder reads fingerprints from the local database.
- After a few samples match identically locally and in production, a last
  migration drops `store__track_preview_fingerprint` and
  `user_notification_audio_sample_fingerprint` from production.
- Supersedes the unarchived change `sample-matching-server-scoring`
  (server-side bulk scoring endpoint and the analyser's `--score-after` call
  to it).

## Capabilities

### New Capabilities

- `local-fingerprint-store`: the analyser's local fingerprint database: what
  it holds, the write order against production (local commit first), failure
  when it is unreachable, the covering index, and the production
  "fingerprinted" record with version.
- `local-sample-matching`: the Python matcher port, incremental matching equal
  to full matching, the add-only match upload endpoint, the command-line
  entry points and the switch-over run.

### Modified Capabilities

- `sample-matching`: the diagnostics endpoint and `findExactMatchForSample`
  requirements are removed; the configured threshold, the fixture-ranking and
  the temporal-coherence requirements apply to the local Python matcher, with
  the preview-id tie-break added.
- `preview-fingerprinting`: `--score-after` runs local incremental matching
  instead of the server-side scoring pass.
- `sample-match-details`: matches are persisted add-only by the upload
  endpoint; `scripts/rescore-sample-matches.sql` goes away.
- `sample-matching-eval`: the manual parity test compares the eval scorer with
  the local matcher instead of the removed diagnostics endpoint.
- `dj-set-tracklist`: the builder copies hashes from the local fingerprint
  database instead of production.
- `analyser-disk-cleanup`: the requirement on
  `run_fingerprint_and_report.py` is removed with the script.

## Impact

- Backend: `packages/back/routes/admin/{api.js,db.js}`,
  `routes/shared/db/fingerprint-matching.js` (tie-break),
  `routes/users/query.js`, `config.js`, migrations (meta version columns; the
  later drop), `scripts/dj-set/*`, `scripts/rescore-sample-matches.sql`
  (removed), tests under `packages/back/test/tests/admin/sample-matching-*`.
- Analyser: a new local store module and matcher module, `analyse_previews.py`
  (upload thread replaced), `panako_processor.py`, `extraction.py`,
  `analysis_fakes.py`, `rescore_loop.sh` (removed), `analyse_all.sh`, Python
  tests; new dependency on the local database (`LOCAL_FINGERPRINT_DATABASE_URL`).
- Operations: the local Postgres must be running and the DJ drive mounted for
  fingerprinting; after the drop, the local database is the only copy of the
  fingerprints (no backup, owner's choice).
