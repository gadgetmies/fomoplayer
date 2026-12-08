-- The analyser's local fingerprint database: preview and sample fingerprints
-- and the sample-matching state. Production keeps only "fingerprinted by
-- version X" rows and the matches (see openspec change
-- local-fingerprint-matching). Idempotent: applied by
-- `python local_fingerprints.py --setup`, and by the tests in a throwaway
-- schema. Building the covering index on a full copy takes hours, which is why
-- nothing applies this file implicitly.
--
-- Table and column names follow the production schema, so the JavaScript
-- matcher (packages/back/routes/shared/db/fingerprint-matching.ts) runs here
-- unchanged.

SET maintenance_work_mem = '1GB';

-- Preview → store track → track, for the JavaScript matcher's result joins.
CREATE TABLE IF NOT EXISTS store__track_preview (
  store__track_preview_id INTEGER PRIMARY KEY,
  store__track_id         INTEGER NOT NULL,
  track_id                INTEGER NOT NULL,
  store_id                INTEGER NOT NULL
);

CREATE OR REPLACE VIEW store__track AS
SELECT DISTINCT store__track_id, track_id, store_id
FROM store__track_preview;

CREATE TABLE IF NOT EXISTS store__track_preview_fingerprint (
  store__track_preview_id                        INTEGER  NOT NULL,
  store__track_preview_fingerprint_hash          BIGINT   NOT NULL,
  store__track_preview_fingerprint_position      REAL,
  store__track_preview_fingerprint_frequency_bin SMALLINT
);

CREATE INDEX IF NOT EXISTS idx_store__track_preview_fingerprint_preview_id
  ON store__track_preview_fingerprint (store__track_preview_id);

-- Stage 1 (hash overlap per preview) reads only this index.
CREATE INDEX IF NOT EXISTS idx_store__track_preview_fingerprint_hash_covering
  ON store__track_preview_fingerprint (store__track_preview_fingerprint_hash)
  INCLUDE (store__track_preview_id, store__track_preview_fingerprint_position);

-- Superseded by the covering index above.
DROP INDEX IF EXISTS idx_store__track_preview_fingerprint_hash;

CREATE TABLE IF NOT EXISTS store__track_preview_fingerprint_meta (
  store__track_preview_id                       INTEGER PRIMARY KEY,
  store__track_preview_fingerprint_count        INTEGER                  NOT NULL,
  store__track_preview_fingerprint_extracted_at TIMESTAMP WITH TIME ZONE NOT NULL
);

ALTER TABLE store__track_preview_fingerprint_meta
  ADD COLUMN IF NOT EXISTS store__track_preview_fingerprint_version TEXT,
  -- NULL until a pass over new previews has matched the preview against every sample.
  ADD COLUMN IF NOT EXISTS store__track_preview_fingerprint_matched_at TIMESTAMP WITH TIME ZONE;

CREATE INDEX IF NOT EXISTS idx_store__track_preview_fingerprint_meta_unmatched
  ON store__track_preview_fingerprint_meta (store__track_preview_id)
  WHERE store__track_preview_fingerprint_matched_at IS NULL;

CREATE TABLE IF NOT EXISTS user_notification_audio_sample_fingerprint (
  user_notification_audio_sample_id                        INTEGER  NOT NULL,
  user_notification_audio_sample_fingerprint_hash          BIGINT   NOT NULL,
  user_notification_audio_sample_fingerprint_position      REAL,
  user_notification_audio_sample_fingerprint_frequency_bin SMALLINT
);

CREATE INDEX IF NOT EXISTS idx_user_notification_audio_sample_fingerprint_hash
  ON user_notification_audio_sample_fingerprint (user_notification_audio_sample_fingerprint_hash);

CREATE INDEX IF NOT EXISTS idx_user_notification_audio_sample_fingerprint_sample_id
  ON user_notification_audio_sample_fingerprint (user_notification_audio_sample_id);

CREATE TABLE IF NOT EXISTS user_notification_audio_sample_fingerprint_meta (
  user_notification_audio_sample_id                       INTEGER PRIMARY KEY,
  user_notification_audio_sample_fingerprint_count        INTEGER                  NOT NULL,
  user_notification_audio_sample_fingerprint_version      TEXT,
  user_notification_audio_sample_fingerprint_extracted_at TIMESTAMP WITH TIME ZONE NOT NULL,
  -- When the last full match of the sample against all previews finished.
  user_notification_audio_sample_fingerprint_matched_at   TIMESTAMP WITH TIME ZONE,
  -- The sample's results changed since they were last uploaded.
  user_notification_audio_sample_fingerprint_results_pending BOOLEAN NOT NULL DEFAULT FALSE
);

-- Per sample, its Stage 1 candidates (the top 100 previews by shared distinct
-- hashes, ties by preview id) with their Stage 2 result. Kept so that a pass
-- over new previews gives exactly what a full match would.
CREATE TABLE IF NOT EXISTS user_notification_audio_sample_candidate (
  user_notification_audio_sample_id                       INTEGER NOT NULL,
  store__track_preview_id                                 INTEGER NOT NULL,
  user_notification_audio_sample_candidate_matching_hashes INTEGER NOT NULL,
  user_notification_audio_sample_candidate_score          INTEGER,
  user_notification_audio_sample_candidate_offset_seconds DOUBLE PRECISION,
  user_notification_audio_sample_candidate_tempo_factor   DOUBLE PRECISION,
  PRIMARY KEY (user_notification_audio_sample_id, store__track_preview_id)
);

CREATE INDEX IF NOT EXISTS idx_user_notification_audio_sample_candidate_preview_id
  ON user_notification_audio_sample_candidate (store__track_preview_id);

CREATE TABLE IF NOT EXISTS local_fingerprint_schema (
  local_fingerprint_schema_version INTEGER NOT NULL
);

DELETE FROM local_fingerprint_schema;
INSERT INTO local_fingerprint_schema (local_fingerprint_schema_version) VALUES (1);
