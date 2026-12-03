## ADDED Requirements

### Requirement: The Python matcher MUST equal the JavaScript matcher

`analyser/sample_matching.py` SHALL implement the two-stage tempo-aware matcher
of `packages/back/routes/shared/db/fingerprint-matching.js` against the local
database: the same tempo-factor grid, Stage 1 threshold on distinct-hash
overlap with the top 100 candidates ordered by matching hashes descending then
preview id ascending, the same Stage 2 scoring and tie-breaks, the same peak
minimum, and results ordered by score descending, matching hashes descending,
preview id ascending, top 10. Both matchers MUST reproduce
`packages/back/test/fixtures/sample-matching/matcher-parity.json`.

#### Scenario: Golden file
- **WHEN** the fixture fingerprints are seeded and each fixture sample is matched by either matcher
- **THEN** the rows (preview, score, matching hashes, tempo factor, offset) equal the golden file

#### Scenario: Production parity before the drop
- **WHEN** local and production hold the same previews and a sample is matched by the production matcher (read-only) and by `sample_matching.py --sample`
- **THEN** both return the same rows

### Requirement: Incremental matching MUST give the same result as a full match

The local database SHALL keep, per sample, its Stage 1 candidates (at most
100) with their matching-hash counts and Stage 2 results, and per preview
whether it has been matched. A pass over new previews SHALL run Stage 1 only
on the unmatched previews for every sample with local fingerprints, merge them
into each sample's candidates, keep the top 100 by the Stage 1 order, score the
new candidates, and mark the previews matched. A full match of a sample SHALL
merge into its candidates the same way. The results of a sample MUST equal a
full match over the same previews.

#### Scenario: Previews arrive in batches
- **WHEN** previews are stored in three batches with a pass after each
- **THEN** each sample's results equal a single full match over all of them

#### Scenario: Preview stored during a full match
- **WHEN** a preview is stored while a sample's full match runs
- **THEN** the next pass over new previews includes it for that sample, and no candidate is counted twice

### Requirement: Matches MUST only ever be added in production

`POST /api/admin/exact-match/audio-samples/:sampleId/matches` SHALL take
`{ matches: [{ preview_id, score, offset_seconds, tempo_factor }], threshold,
bucket_seconds }`, insert new pairs into `user_notification_audio_sample_match`
with a notification event for the sample's owner, update score, offset, tempo
factor, threshold and bucket size of pairs already stored while keeping
`matched_at` and `notified_at`, and MUST NOT delete any match. Unknown preview
ids SHALL be skipped. An unknown sample SHALL return 404.

#### Scenario: A better match does not displace an older one
- **WHEN** a sample has 10 stored matches and an upload contains 10 others
- **THEN** the sample has 20 matches and the first 10 keep their notified state

#### Scenario: Repeated upload
- **WHEN** the same matches are uploaded twice
- **THEN** no second notification event is created

#### Scenario: Deleted sample
- **WHEN** the analyser uploads matches for a sample that no longer exists
- **THEN** the response is 404 and the analyser deletes the sample's local fingerprints, meta and candidates

### Requirement: Matching MUST run without an operator

The combined worker SHALL run a pass over new previews after every
`--match-every` stored previews (default 50) and when its queue is empty, and
upload the results of every sample whose results changed. The samples worker
SHALL fully match each newly fingerprinted sample and upload its results.
`python analyser/sample_matching.py` SHALL offer `--pending` (pass over new
previews), `--sample ID` (full match of one sample) and `--all` (clear all
candidates and fully match every sample), each uploading changed results.
Each sample matched SHALL log one line with sample id, threshold, sample hash
count, candidate count, top score and top preview id (null when none).

#### Scenario: New preview matches an existing sample
- **WHEN** the combined worker stores a preview that contains a sample
- **THEN** within the next pass the match is uploaded and the sample's owner gets a notification event

#### Scenario: New sample
- **WHEN** the samples worker fingerprints a new sample
- **THEN** it is fully matched against all local previews and its matches are uploaded

### Requirement: Matcher settings MUST come from the analyser's configuration

The matcher SHALL read `SAMPLE_MATCH_DEFAULT_THRESHOLD` (required; unset
stops matching with an error naming it), `SAMPLE_MATCH_BUCKET_SECONDS`
(default 0.5), `SAMPLE_MATCH_PEAK_BUCKET_MIN` (default 3) and
`SAMPLE_MATCH_MAX_TEMPO_DEVIATION` (default 0.08) from the analyser's
environment, and send the threshold and bucket size with each upload.

#### Scenario: Missing threshold
- **WHEN** `SAMPLE_MATCH_DEFAULT_THRESHOLD` is unset and a pass starts
- **THEN** the pass stops with an error naming the variable and nothing is uploaded
