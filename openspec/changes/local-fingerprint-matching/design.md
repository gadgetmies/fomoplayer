## Context

The approved design is
`docs/superpowers/specs/2026-12-03-local-fingerprint-matching-design.md`; read
it first. In short: preview and sample fingerprints and the sample matching
move from production to the analyser machine's local Postgres (Postgres 17 on
the DJ drive, port 55451, database `fomoplayer_fingerprints`, already a full
copy of production), and production keeps only "fingerprinted by version X"
rows and the matches.

Today:

- The combined worker (`analyser/analyse_previews.py`) fingerprints previews
  and posts the rows to `POST /api/admin/exact-match/previews/fingerprints`
  from one upload thread (`analysis_stages.upload_fingerprints` →
  `extraction.upload_preview_fingerprints`, serialised by `.upload_lock`).
  The separate-workers path (`panako_processor.py --previews`) does the same
  and can call the server-side scoring endpoint with `--score-after`.
- `panako_processor.py --audio-samples` posts sample fingerprints to
  `POST /api/admin/exact-match/audio-samples/fingerprints`.
- `matchFingerprints` (`packages/back/routes/shared/db/fingerprint-matching.js`)
  is the only matcher; `findExactMatchForSample` wraps it with settings from
  `SAMPLE_MATCH_*`; `persistSampleMatches` replaces a sample's match set.
- The local database has `store__track_preview` (id, store track, track,
  store), `store__track_preview_fingerprint`,
  `store__track_preview_fingerprint_meta` (id, count, extracted_at),
  `user_notification_audio_sample_fingerprint`, and a `store__track` view.
  Indexes: hash (6 GB) and preview id (5.8 GB) on the fingerprint table.
- CI runs only the backend tests (`.github/workflows/node.js.yml`); the
  analyser's pytest suite runs locally.

## Goals / Non-Goals

**Goals:** as in the approved design: production holds no fingerprints;
incremental matching equal to full matching; add-only match uploads; the
analysis gets faster; the production tables are dropped after verification.

**Non-Goals:** no backup of the local database; no change to the match
display or e-mails; no change to the matching algorithm except a
deterministic tie-break; no multi-machine analyser.

## Decisions

### 1. One schema file for the local database

`analyser/local_fingerprints.sql` defines the local schema idempotently
(`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF
NOT EXISTS`) and ends by writing a schema version into
`local_fingerprint_schema`. It is applied by
`python local_fingerprints.py --setup`, never implicitly, because building the
covering index on 870 million rows takes hours. The store module refuses to
work (clear error naming `--setup`) when the recorded schema version differs
from the one it expects.

The same file creates the schema for tests: the analyser's pytest suite
applies it in a throwaway Postgres schema, and the backend's JavaScript
matcher tests apply it in a Postgres schema `local_fingerprints` of the test
database, then run `matchFingerprints` with a `db` whose session sets
`search_path` to it. This keeps the JavaScript matcher's tests working after
the production tables are dropped.

Local additions to the existing tables:

- `store__track_preview_fingerprint_meta`: `..._version text`,
  `..._matched_at timestamptz` (null until an incremental pass has matched the
  preview against every sample); partial index on unmatched rows.
- `user_notification_audio_sample_fingerprint_meta` (new locally): sample id,
  count, version, extracted_at, `..._matched_at` (full match done).
- `user_notification_audio_sample_candidate` (new): per sample, its Stage 1
  candidates with `matching_hashes` and the Stage 2 result (score, offset,
  tempo factor); at most 100 per sample.
- Covering index `(hash) INCLUDE (store__track_preview_id, position)` replaces
  the plain hash index (same lookups, and Stage 1 becomes index-only); a
  sample-side `(sample id)` index.

Alternative: put the schema in a backend migration. Rejected: the local
database is not the backend's database and must not run backend migrations.

### 2. Write order and failure

`local_fingerprints.store_preview(preview, fingerprints, version)` writes the
`store__track_preview` row, replaces the preview's fingerprint rows and
upserts its meta (count, version, extracted_at, matched_at = null) in one
transaction; only after the commit does the worker call the production record
endpoint. A failed record call leaves the preview queued in production; it is
fingerprinted again later and the local write replaces its rows. A connection
or schema error is raised, so the worker stops the fingerprint stage with the
message instead of skipping the preview.

The combined worker keeps one "store" thread in place of the upload thread
(local insert, then the small record POST). `.upload_lock` and
`--max-queued-uploads` go: a local insert of a few thousand rows takes
milliseconds.

### 3. Production record

Migration `…-fingerprint-meta-version`: on both meta tables, add
`..._version text NOT NULL DEFAULT '<today's version>'`, drop the default,
drop `..._count`. The record endpoints take `{ preview_id | sample_id,
version }`; a body with `fingerprints` is rejected with 400 so an old
analyser fails loudly instead of uploading rows into a table that is gone.

The fingerprinter version is `extraction.FINGERPRINTER_VERSION`, built from
the Panako version and the settings that change hashes
(`PANAKO_CONFIG_ARGS`, sample rate, time resolution), for example
`panako-2.1;PANAKO;16000;128`. Queues keep checking only that a meta row
exists.

### 4. Python matcher port

`analyser/sample_matching.py` holds:

- `tempo_factor_grid(max_deviation, bucket_seconds, span_seconds)` equal to
  `tempoFactorGrid`;
- `stage1(conn, sample_id, preview_ids=None)`: distinct-hash overlap per
  preview above the threshold, ordered `matching_hashes DESC,
  store__track_preview_id ASC`, top 100; with `preview_ids` restricted to
  them (reads by preview id, not by hash);
- `stage2(conn, sample_id, preview_ids)`: the tempo-grid scoring of the given
  candidates, same SQL and tie-breaks as the JavaScript matcher;
- `match_sample(conn, sample_id)` (full) and `match_new_previews(conn)`
  (incremental), both ending in `merge_candidates`: upsert the new candidates,
  keep the top 100 per sample by the Stage 1 order, score the new ones;
- `results(conn, sample_id)`: candidates with peak ≥ the minimum, ordered
  `score DESC, matching_hashes DESC, preview id ASC`, top 10.

Full and incremental passes both merge rather than replace, so they commute:
a preview stored while a full match runs is picked up by the next incremental
pass and merged idempotently. A preview fingerprinted again loses its
candidate rows and is matched again as new (a candidate it displaced earlier
does not return; `--all` rebuilds everything if that ever matters).

Settings come from the analyser's environment: `SAMPLE_MATCH_DEFAULT_THRESHOLD`
(required, as in production today; the switch-over sets it to 0.008 in
`analyser/.env`), `SAMPLE_MATCH_BUCKET_SECONDS` (0.5),
`SAMPLE_MATCH_PEAK_BUCKET_MIN` (3), `SAMPLE_MATCH_MAX_TEMPO_DEVIATION`
(0.08). Each match pass logs one line per sample: id, threshold, sample hash
count, candidate count, top score and preview.

The JavaScript matcher gets the same tie-breaks (Stage 1 and final order by
preview id). Parity is checked against one golden file,
`packages/back/test/fixtures/sample-matching/matcher-parity.json`: the
fixture fingerprints' expected rows for each fixture sample. The backend test
asserts the JavaScript matcher reproduces it; the analyser test seeds the same
fixtures and asserts the Python matcher, full and incremental, reproduces it.

Alternative: run the JavaScript matcher from Python through Node. Rejected by
the owner (approach 1 in the approved design).

### 5. When matching runs

- The combined worker's store thread runs `match_new_previews` after every
  `--match-every` stored previews (default 50) and when the queue empties.
- `panako_processor.py --previews` runs it after each batch, replacing
  `--score-after`'s server call (`--score-after N` now means "match after N
  stored previews").
- `panako_processor.py --audio-samples` stores the sample locally, records it
  in production, runs `match_sample` and uploads its results.
- `python sample_matching.py --pending | --sample ID | --all` runs a pass by
  hand; `--all` clears the candidate sets and matches every sample in full.

### 6. Add-only upload

`POST /api/admin/exact-match/audio-samples/:sampleId/matches` with `{ matches:
[{ preview_id, score, offset_seconds, tempo_factor }], threshold,
bucket_seconds }`. `addSampleMatches` runs the upsert half of today's
`persistSampleMatches` (insert with notification event, update score, offset
and tempo on existing pairs, keep `matched_at` and `notified_at`) and never
deletes. `persistSampleMatches` and its delete step go with the bulk scoring
endpoint (no other caller). Unknown sample → 404, and the analyser then deletes
the sample's local fingerprints, meta and candidates (the user deleted it).
Unknown preview ids are skipped.

After each pass the analyser uploads the current results of every sample
whose results changed; the endpoint is idempotent, so a repeated upload is
harmless.

### 7. DJ-set tools

`scripts/dj-set/tracklist.js` copies hashes from `LOCAL_FINGERPRINT_DATABASE_URL`
(default the local database) instead of `DATABASE_URL`, still in a read-only
session. `truth-from-akin.js` reads `count > 0` from the local meta table.

### 8. Removed tooling

`analyser/run_fingerprint_and_report.py` (a development runner that writes
fingerprints and matches into the backend database), `analyser/rescore_loop.sh`
and `packages/back/scripts/rescore-sample-matches.sql` are deleted: all three
read or write the production fingerprint tables, and `sample_matching.py`
replaces them. `analyser/eval/` keeps its pure scorer; its manual parity test
compares against `sample_matching.py` on the local database.

## Risks / Trade-offs

- [The DJ drive fails after the drop] → the fingerprints are rebuilt by
  re-downloading previews; accepted by the owner (no backup).
- [The local Postgres is not running after a restart] → the fingerprint stage
  stops with a message naming the start command; nothing is marked done.
- [An old analyser checkout posts fingerprint rows] → 400 from the record
  endpoint, so it fails loudly.
- [The two matchers drift] → one golden file checked by both test suites.
- [Covering index build time on 870 million rows] → done once by `--setup`
  while the analyser is paused; it replaces the 6 GB hash index, net about
  +15–20 GB on a drive with 156 GB free.
- [A sample collects many matches over time] → accepted (owner): matches are
  never removed by matching; the list has no cap.

## Migration Plan

1. Merge and deploy the backend (meta version migration, new endpoints, old
   endpoints removed) together with the analyser change; the production
   fingerprint tables stay for now.
2. Pause the analyser, run `copy-new-from-production.sh`, then
   `python local_fingerprints.py --setup` (covering index, new tables,
   versions backfilled, local sample meta built from the copied sample
   fingerprints).
3. Verify: for samples 14, 15, 16 and 18, the production JavaScript matcher run
   read-only against production equals `sample_matching.py --sample` on the
   local database.
4. `python sample_matching.py --all` (switch-over run: adds matches only), then
   restart the analyser.
5. After a day of new previews being matched and released, and with the
   owner's go-ahead in the session: commit the drop migration
   (`…-drop-production-fingerprints`) on this branch and merge and deploy it as
   a second step. It is not in the first merge, because a migration runs on
   deploy and a skipped one is never run again. Then `VACUUM` and check the
   volume size.

Rollback before step 5: redeploy the previous backend and analyser; the
production tables still hold everything up to the switch, and the previews
fingerprinted since are in the local database (they can be copied back).
After step 5 there is no rollback from production data.

## Open Questions

None.
