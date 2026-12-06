-- Restore the original fingerprint column types. The *_created_at columns come
-- back with the time of this migration, since the original values are gone.

DROP POLICY IF EXISTS query_user_notification_audio_sample_fingerprint
  ON user_notification_audio_sample_fingerprint;

ALTER TABLE user_notification_audio_sample_fingerprint
  ALTER COLUMN user_notification_audio_sample_id TYPE BIGINT,
  ALTER COLUMN user_notification_audio_sample_fingerprint_position TYPE DOUBLE PRECISION,
  ALTER COLUMN user_notification_audio_sample_fingerprint_frequency_bin TYPE INTEGER,
  ADD COLUMN user_notification_audio_sample_fingerprint_created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE POLICY query_user_notification_audio_sample_fingerprint ON user_notification_audio_sample_fingerprint
  FOR SELECT TO fomoplayer_query
  USING (user_notification_audio_sample_id IN (
    SELECT user_notification_audio_sample_id FROM user_notification_audio_sample
    WHERE meta_account_user_id = current_setting('app.current_user_id')::int
  ));

ALTER TABLE store__track_preview_fingerprint
  ALTER COLUMN store__track_preview_id TYPE BIGINT,
  ALTER COLUMN store__track_preview_fingerprint_position TYPE DOUBLE PRECISION,
  ALTER COLUMN store__track_preview_fingerprint_frequency_bin TYPE INTEGER,
  ADD COLUMN store__track_preview_fingerprint_created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
