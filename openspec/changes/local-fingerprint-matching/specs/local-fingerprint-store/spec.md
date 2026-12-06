## ADDED Requirements

### Requirement: The local fingerprint database MUST be set up from one schema file

`analyser/local_fingerprints.sql` SHALL define the local fingerprint database
idempotently: the preview map, preview fingerprints and meta (with count,
version, extracted_at and matched_at), sample fingerprints and meta, the
per-sample candidate table, the covering index
`(hash) INCLUDE (store__track_preview_id, position)` in place of the plain hash
index, and a recorded schema version. `python analyser/local_fingerprints.py
--setup` SHALL apply it. The store module MUST refuse to read or write when the
recorded schema version is not the one it expects, with a message naming
`--setup`.

#### Scenario: Setup on an existing copy
- **WHEN** `--setup` runs against the existing local copy
- **THEN** the new tables, columns and indexes exist, existing rows are kept, and running it again changes nothing

#### Scenario: Outdated schema
- **WHEN** the worker connects to a database whose schema version is older than expected
- **THEN** it stops with an error that names `local_fingerprints.py --setup`

### Requirement: Fingerprints MUST be committed locally before production records them

For each fingerprinted preview or sample, the analyser SHALL write the
fingerprints, the meta row (count, version, extracted_at, matched_at null) and,
for a preview, its `store__track_preview` row (preview, store track, track,
store) to the local database in one transaction, replacing earlier rows of the
same preview or sample, and only after that commit call the production record
endpoint. No fingerprint rows SHALL be sent to production.

#### Scenario: Record after commit
- **WHEN** a preview is fingerprinted
- **THEN** its rows are in the local database before the record request is sent

#### Scenario: Record request fails
- **WHEN** the record request fails after the local commit
- **THEN** the preview stays unrecorded in production, is served again later, and the second local write replaces its rows

#### Scenario: Zero fingerprints
- **WHEN** Panako finds no fingerprints in a preview
- **THEN** the local meta row has count 0 and production records the preview as fingerprinted

### Requirement: An unreachable local database MUST stop fingerprinting

The fingerprint stage SHALL stop when the local database cannot be reached
(server stopped, DJ drive not mounted), with an error naming
`LOCAL_FINGERPRINT_DATABASE_URL` and the start command, and MUST NOT record any
preview or sample in production.

#### Scenario: Server stopped
- **WHEN** the local Postgres is not running and a preview finishes fingerprinting
- **THEN** the worker reports the connection error and production receives no record for that preview

### Requirement: Production MUST record fingerprinting by version, without fingerprints or counts

Production SHALL keep, in `store__track_preview_fingerprint_meta` and
`user_notification_audio_sample_fingerprint_meta`, a non-null
`..._version` text column and no count column; existing rows get the version of
the fingerprinter in use at the migration. `POST
/api/admin/exact-match/previews/fingerprints` and `POST
/api/admin/exact-match/audio-samples/fingerprints` SHALL take `{ preview_id |
sample_id, version }`, upsert the meta row (version, extracted_at = now) and,
for a preview, release its stored audio as before. A body that carries
`fingerprints` MUST be rejected with 400. The queues SHALL keep serving
previews and samples that have no meta row, whatever the version.

#### Scenario: Record a preview
- **WHEN** the analyser posts `{ preview_id: 7, version: "panako-2.1;PANAKO;16000;128" }`
- **THEN** preview 7 has a meta row with that version, it leaves the fingerprint queue, and its stored audio is released once its other analyses are done

#### Scenario: Old analyser
- **WHEN** a request body contains `fingerprints`
- **THEN** the response is 400 and nothing is written
