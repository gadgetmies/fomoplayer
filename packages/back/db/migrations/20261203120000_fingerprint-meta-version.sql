-- migrate:up
-- Production records which fingerprinter fingerprinted each preview and
-- sample; the fingerprints and their counts live in the analyser's local
-- fingerprint database (openspec change local-fingerprint-matching). Existing
-- rows were made by the fingerprinter in use today (analyser/extraction.py
-- FINGERPRINTER_VERSION). ADD COLUMN with a constant default does not rewrite
-- the table.
ALTER TABLE store__track_preview_fingerprint_meta
  ADD COLUMN store__track_preview_fingerprint_version TEXT NOT NULL DEFAULT 'panako-2.1;STRATEGY=PANAKO;16000/128';
ALTER TABLE store__track_preview_fingerprint_meta
  ALTER COLUMN store__track_preview_fingerprint_version DROP DEFAULT,
  DROP COLUMN store__track_preview_fingerprint_count;

ALTER TABLE user_notification_audio_sample_fingerprint_meta
  ADD COLUMN user_notification_audio_sample_fingerprint_version TEXT NOT NULL DEFAULT 'panako-2.1;STRATEGY=PANAKO;16000/128';
ALTER TABLE user_notification_audio_sample_fingerprint_meta
  ALTER COLUMN user_notification_audio_sample_fingerprint_version DROP DEFAULT,
  DROP COLUMN user_notification_audio_sample_fingerprint_count;

-- migrate:down
-- The counts are gone from production; the analyser's local database has them.
ALTER TABLE store__track_preview_fingerprint_meta
  ADD COLUMN store__track_preview_fingerprint_count INTEGER NOT NULL DEFAULT 0,
  DROP COLUMN store__track_preview_fingerprint_version;
ALTER TABLE store__track_preview_fingerprint_meta
  ALTER COLUMN store__track_preview_fingerprint_count DROP DEFAULT;

ALTER TABLE user_notification_audio_sample_fingerprint_meta
  ADD COLUMN user_notification_audio_sample_fingerprint_count INTEGER NOT NULL DEFAULT 0,
  DROP COLUMN user_notification_audio_sample_fingerprint_version;
ALTER TABLE user_notification_audio_sample_fingerprint_meta
  ALTER COLUMN user_notification_audio_sample_fingerprint_count DROP DEFAULT;
