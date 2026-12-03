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
