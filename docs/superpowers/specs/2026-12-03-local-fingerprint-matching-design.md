# Local fingerprint storage and sample matching

Date: 2026-12-03. Branch `local-fingerprint-matching`.

## Intent

Preview fingerprints (Panako audio hashes) are 95 % of the production
database: `store__track_preview_fingerprint` holds 870 million rows and takes
54 GB on Railway, about $8 a month of volume storage, and every new preview's
fingerprints are a slow insert into its hash index (the analyser's upload
thread is the bottleneck of analysis). Production uses them for one thing:
matching the audio samples users upload (`user_notification_audio_sample`)
against previews, so the user gets an email when a track containing the sample
appears.

The owner wants the fingerprints and the matching to live on the analyser
machine (the owner's laptop), and production to receive only the results:

- the analyser downloads the preview and sample audio from production as
  today, fingerprints it and stores the fingerprints in the local Postgres on
  the DJ drive;
- it matches samples against previews there;
- it uploads the matches; production stores them and sends the emails as
  today;
- once a few samples give the same matches locally as in production, the
  production fingerprint table is dropped.

## Goals

- Production holds no preview or sample fingerprints, only a record that each
  preview or sample was fingerprinted, and by which fingerprinter version.
- Matching is incremental: new previews are matched against all samples, and a
  new sample is matched against all previews. No periodic full re-scoring.
- A user notices nothing except that matches arrive (today nothing re-scores
  samples automatically, so new previews are never matched; after this change
  they are).
- The analysis gets faster, because a local insert replaces the slow
  production upload.

## Non-goals

- No bucket or other backup of the local fingerprints (owner, 2026-12-02).
- No change to how matches are shown or emailed (the
  `user_notification_audio_sample_match` table, the `notifySampleMatches`
  job). The only change to how they are stored: matches are only ever added
  (below).
- No change to the matching algorithm or its settings.
- The analyser keeps running on one machine; no multi-machine setup.

## Anti-goals

- Production must never record a preview as fingerprinted before its
  fingerprints are committed locally: that preview's audio would be released
  and its fingerprints lost.
- The local database being down or the DJ drive unmounted must stop the
  fingerprint stage with a clear message, not skip previews or mark them done.
- A match, once found, is never removed by matching, so the user is never
  told about the same track twice (owner, 2026-12-03). Deleting a match also
  deletes its notification event and its `notified_at`, so a match that came
  back would be emailed again.

## Constraints and facts

- Local database: Postgres 17 at `/Volumes/DJ/fomoplayer-fingerprints/pg`,
  port 55451, database `fomoplayer_fingerprints`, already a full copy of
  production (132,317 previews, 870.5 million rows on 2026-12-02) with the
  tables `store__track_preview` (preview → store track → track map),
  `store__track_preview_fingerprint`, `store__track_preview_fingerprint_meta`,
  `user_notification_audio_sample_fingerprint` and a `store__track` view. It
  does not start by itself after a restart. The incremental copy script
  `/Volumes/DJ/fomoplayer-fingerprints/copy-new-from-production.sh` brings it
  level with production.
- The DJ drive is an SSD on USB 3.1 (5 Gb/s), 156 GB free.
- Matching speed today, measured locally (cold cache): a full match of one
  sample takes 24 s to 14 min, 20 min for all 6 samples. The cause is a heap
  read per matched fingerprint row, because Stage 1 (hash overlap) needs the
  preview id, which the hash index does not hold. A covering index
  `(hash) INCLUDE (store__track_preview_id, position)` (about 20–27 GB) makes
  Stage 1 index-only: on sample 16 an index-only count took 0.6 s against
  38.8 s with heap reads.
- Matcher settings come from production environment variables today
  (`SAMPLE_MATCH_DEFAULT_THRESHOLD` = 0.008, bucket 0.5 s, peak minimum 3,
  tempo deviation ±8 %, `packages/back/routes/admin/db.js`
  `findExactMatchForSample`).
- `persistSampleMatches(sampleId, matches, threshold, bucketSeconds)` replaces
  a sample's whole match set: it upserts the given matches, deletes the rest,
  keeps `notified_at` on pairs that stay, and creates a notification event for
  each new pair.
- Production readers of the fingerprint count: only
  `queryAudioSamplesWithFingerprint` (lists samples for the server-side bulk
  re-scoring, which goes away) and the offline script
  `scripts/dj-set/truth-from-akin.js` (`count > 0`). Everything else checks
  only that the meta row exists. So production does not need the count.
- The front end calls none of the `/api/admin/exact-match/*` endpoints.

## Approaches considered

1. **Node script reusing the production matcher.** The analyser calls a small
   Node script that runs `matchFingerprints`
   (`packages/back/routes/shared/db/fingerprint-matching.js`) against the local
   database. One matcher, but the Python analyser depends on the back-end
   package and Node.
2. **Python port of the matcher (chosen by the owner).** The analyser runs the
   same two-stage SQL from Python against the local database. The analyser
   stays self-contained; the cost is a second copy of the matcher, kept equal
   by a parity test.
3. **A full local back end.** Run the Fomo Player back end locally against the
   local database. Most reuse, but a whole server to run and keep in step with
   production.

## Design

### Production

- **Fingerprint meta without count, with version.** A migration replaces
  `store__track_preview_fingerprint_count` and
  `user_notification_audio_sample_fingerprint_count` with
  `store__track_preview_fingerprint_version` and
  `user_notification_audio_sample_fingerprint_version` (`text`). Existing rows
  get the version string of today's fingerprinter. A row means "fingerprinted
  by that version", including previews where Panako found nothing.
- **The version is a record, not a queue key (builder's call after review).**
  A preview or sample still needs fingerprinting when it has no meta row, as
  today; the queues, the audio prefetch and the audio release
  (`analysedCondition` in `routes/admin/preview-audio.js`) do not look at the
  version. Preview audio is deleted after analysis, so re-fingerprinting after
  a fingerprinter change means downloading from the stores again; that stays a
  manual run (`analyse_all.sh --previews --direct-download` on previews whose
  version is old), not an automatic re-queue.
- **Record endpoints.** `POST /api/admin/exact-match/previews/fingerprints` and
  `/audio-samples/fingerprints` take `{ id, version }` and no fingerprints:
  they upsert the meta row and, for previews, release the stored audio as
  today.
- **Match upload endpoint, add only.** `POST /api/admin/exact-match/audio-samples/:sampleId/matches`
  takes matches plus the threshold and bucket size used. It inserts new
  pairs (each with a notification event, as `persistSampleMatches` does) and
  updates the score, offset and tempo factor of pairs already stored, keeping
  `matched_at` and `notified_at`. It never deletes. `persistSampleMatches`
  gets an add-only mode, or the endpoint uses a new function sharing its
  upsert; the delete step stays only for callers that need replacement, if
  any remain.
- **Match limit.** The matcher still returns at most 10 matches per pass, but
  since nothing is deleted a sample can collect more than 10 over time. The
  front end already lists all of a sample's stored matches.
- **Removed:** the fingerprint inserts in `upsertPreviewFingerprints` and
  `upsertAudioSampleFingerprints`, `findExactMatchForSample`, the endpoints
  `GET /exact-match/audio-samples/:sampleId/match`,
  `GET /exact-match/diagnostics` and `POST /exact-match/audio-samples/matches`
  (server-side bulk scoring), the `SAMPLE_MATCH_*` settings, and the two
  fingerprint tables from the user-query allowlist
  (`routes/users/query.js`).
- **Dropping the tables** is a separate, last migration, applied only after
  the verification below: it drops `store__track_preview_fingerprint` and
  `user_notification_audio_sample_fingerprint`. Its operator note says to run
  `VACUUM` afterwards and to check the volume size.

### Analyser (Python)

- **Local store module.** One module owns the local database connection
  (`LOCAL_FINGERPRINT_DATABASE_URL`, default
  `postgres://localhost:55451/fomoplayer_fingerprints`): insert a preview's
  fingerprints and meta (count stays here), insert a sample's fingerprints,
  record the preview → track map row, and the matching queries. It fails
  loudly when the database cannot be reached.
- **Write order.** For each fingerprinted preview or sample: commit the
  fingerprints locally, then call the production record endpoint. If the
  record call fails, the preview stays queued in production and is
  fingerprinted again later; the local insert replaces its rows.
- **Both worker paths.** The combined worker (`analyse_previews.py`, its
  upload thread) and the separate-workers path (`panako_processor.py`) write
  locally through the same module. The upload thread and its queue limit
  (`--max-queued-uploads`) can go, since local inserts are fast.
- **Preview → track map.** The JavaScript matcher used by the DJ-set tools
  joins previews to store tracks and tracks, so the analyser records the
  local `store__track_preview` row (preview, store track, track, store) with
  each preview's fingerprints; the queue response carries `track_id` and gets
  `store__track_id` and `store_id` if it lacks them. The Python matcher needs
  only preview ids, because production joins the tracks itself when it stores
  the matches.
- **Matcher port.** A Python function equal to `matchFingerprints`: the
  tempo-factor grid (`tempoFactorGrid`), sample statistics, and the same
  two-stage SQL with the same tie-breaks and limits, with settings from the
  analyser's configuration using today's production values as defaults.
- **Incremental matching gives exactly the full result (builder's call after
  review).** Stage 1's hash-overlap count is per preview, and Stage 2 scores
  each candidate on its own, so the local database keeps, per sample, its
  current Stage 1 candidates (the top 100 by shared hashes, with their counts
  and Stage 2 results), not only the matches.
  - *New previews:* the local database records which previews have been
    matched. A pass runs Stage 1 for every sample restricted to the unmatched
    previews, merges them into the sample's candidates, keeps the top 100,
    scores the new ones in Stage 2, and takes the top results as the full
    matcher would. It runs after every batch of new previews and on demand.
  - *New sample:* once its fingerprints are stored locally, a full match
    against all previews fills its candidates.
  - Ties at the 100-candidate cut are broken by preview id in both matchers
    (today the order of tied previews is undefined), so incremental and full
    runs agree. The parity test also checks incremental against full.
- **Covering index** `(hash) INCLUDE (store__track_preview_id, position)` on
  the local fingerprint table, so full matches of new samples take seconds to
  a few minutes instead of up to 14 minutes.
- **Command line:** a command to match all samples from scratch (rebuilds the
  local candidate sets and uploads the results, adding only), and one to match
  one sample; both used for verification and recovery.
- **Switch-over.** The first run matches every sample against all previews.
  It can only add matches, so today's 14 stay, and the owner may get emails
  for older tracks found since the October scoring.

### DJ-set tools (Node)

`scripts/dj-set/tracklist.js` and `scripts/dj-set/lib/local-mirror.js` mirror
fingerprints from `DATABASE_URL` (production today). They read from the local
fingerprint database instead, and keep using the JavaScript
`matchFingerprints`, which stays for them. `truth-from-akin.js` reads the
fingerprint count from the local meta table.

### Keeping the two matchers equal

A parity test runs both matchers on the same fixture fingerprints
(`packages/back/test/lib/fingerprint-fixtures.js`, as used by the
`sample-matching-*` tests) and compares the rows: preview, score, tempo
factor, offset and Stage 1 ratio.

## Verification and the drop

1. Pause the analyser, run `copy-new-from-production.sh`, so local and
   production hold the same previews.
2. For a few samples (for example 14, which has matches, and the short ones
   15, 16 and 18), run the production matcher read-only against production
   and the Python matcher against the local database, with the same settings.
   The rows must be identical.
3. Run the new analyser with local writes for a while and check that matches
   for new previews reach production and that preview audio is still released.
4. Then apply the drop migration in production (owner's go-ahead in the
   session; it is not reversible from production data).

## Accepted risk

After the drop, the local database is the only copy of the preview
fingerprints, and preview audio is deleted after analysis. If the DJ drive
fails, the fingerprints must be rebuilt by downloading every preview again
from the stores (weeks of analysis), and matches for new previews stop until
then. The owner chose this over a bucket backup.

## Left to the builder

- The fingerprinter version string's format (for example Panako version plus
  the configuration that changes hashes, from
  `analyser/extraction.py` `PANAKO_CONFIG_ARGS`).
- How the local database records matched previews and current match sets
  (columns or tables), and how big a matching batch is.
- Whether the Python port reads the SQL from a file shared with the
  JavaScript matcher, or holds its own copy checked by the parity test.
- Whether the covering index replaces the plain hash index.
