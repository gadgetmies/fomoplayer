## 1. Local fingerprint database

- [x] 1.1 Write `analyser/local_fingerprints.sql`: idempotent schema (preview map, preview fingerprints, preview meta with version and matched_at, sample fingerprints and meta, candidate table, covering index replacing the plain hash index, sample id index, schema version)
- [x] 1.2 Write `analyser/local_fingerprints.py`: connection from `LOCAL_FINGERPRINT_DATABASE_URL`, schema-version check, `--setup` (applies the schema, backfills versions and the local sample meta), `store_preview`, `store_sample`, `delete_sample`; clear errors for an unreachable database or an old schema
- [x] 1.3 Add `extraction.FINGERPRINTER_VERSION` built from the Panako settings
- [x] 1.4 pytest for the store module against a throwaway schema (write order, replace on rewrite, zero fingerprints, old schema refused)

## 2. Python matcher

- [x] 2.1 Add the preview-id tie-breaks to `packages/back/routes/shared/db/fingerprint-matching.js` (Stage 1 cut and final order)
- [x] 2.2 Generate `packages/back/test/fixtures/sample-matching/matcher-parity.json` from the fixture fingerprints with the JavaScript matcher, and add a backend test that the matcher reproduces it, running on the local schema (`local_fingerprints` Postgres schema built from `analyser/local_fingerprints.sql`)
- [x] 2.3 Move the JavaScript matcher's existing tests (`sample-matching-tempo`, the fixture ranks of `sample-matching-regression`) onto the local schema
- [x] 2.4 Write `analyser/sample_matching.py`: settings from the environment, tempo grid, Stage 1 (all or given previews), Stage 2, candidate merge, results, `match_sample`, `match_new_previews`, per-sample log line
- [x] 2.5 pytest: Python matcher reproduces the golden file (full), incremental in batches equals full, a preview stored during a full match is counted once, missing threshold stops the pass
- [x] 2.6 Command line `sample_matching.py --pending | --sample ID | --all` with upload of changed results

## 3. Backend

- [x] 3.1 Migration: fingerprint meta version columns replace the count columns (backfilled with today's version)
- [x] 3.2 Record endpoints take `{ id, version }`, reject a body with `fingerprints` (400); preview record still releases stored audio
- [x] 3.3 Add-only upload: `addSampleMatches` and `POST /api/admin/exact-match/audio-samples/:sampleId/matches` (404 for an unknown sample, unknown previews skipped)
- [x] 3.4 Remove `findExactMatchForSample`, `persistSampleMatches`, `queryFingerprintDiagnostics`, the match/diagnostics/bulk-scoring endpoints, `queryAudioSamplesWithFingerprint`, the `SAMPLE_MATCH_*` backend settings, the fingerprint tables in the user-query allowlist and `scripts/rescore-sample-matches.sql`; delete or rewrite their tests
- [x] 3.5 Backend tests for the record endpoints and the add-only upload (no displacement, repeated upload makes no second event, offset/tempo update keeps notified state, 404)

## 4. Analyser workers

- [x] 4.1 Combined worker: the upload thread becomes a store thread (local store, then record); drop `.upload_lock` use (`--max-queued-uploads` stays as the memory bound on fingerprints waiting to be stored); run a matching pass every `--match-every` stored previews and when the queue empties
- [x] 4.2 `panako_processor.py --previews`: store locally and record; `--score-after` runs local matching passes
- [x] 4.3 `panako_processor.py --audio-samples`: store the sample locally, record it, fully match it and upload; delete local data of a sample the backend no longer knows
- [x] 4.4 Update `analysis_fakes.py` (record endpoints, match uploads) and the analyser tests that covered uploads
- [x] 4.5 Delete `run_fingerprint_and_report.py`, `rescore_loop.sh` and their test; point `analyser/eval` parity test at the local matcher; update `analyser/README.md` (local database, setup, start command, matching commands)

## 5. DJ-set tools

- [x] 5.1 `scripts/dj-set/tracklist.js` and `lib/local-mirror.js` copy hashes from `LOCAL_FINGERPRINT_DATABASE_URL`; `truth-from-akin.js` reads the local meta count

## 6. Verification and switch-over

- [ ] 6.1 Relevant test subsets green during the work; full backend suite (`yarn test`) and analyser pytest green at the tip
- [ ] 6.2 Pause the analyser, run `copy-new-from-production.sh`, then `local_fingerprints.py --setup` on the real local database
- [ ] 6.3 For samples 14, 15, 16 and 18: production JavaScript matcher (read-only against production) equals `sample_matching.py --sample` on the local database
- [ ] 6.4 Owner merges and deploys; add `SAMPLE_MATCH_DEFAULT_THRESHOLD=0.008` to `analyser/.env`; run `sample_matching.py --all`; restart the analyser
- [ ] 6.5 After a day: new previews are matched and released, the store thread keeps up

## 7. Drop the production tables (second merge)

- [ ] 7.1 With the owner's go-ahead: migration dropping `store__track_preview_fingerprint` and `user_notification_audio_sample_fingerprint`; merge and deploy
- [ ] 7.2 `VACUUM` in production, check the volume size, record the result
