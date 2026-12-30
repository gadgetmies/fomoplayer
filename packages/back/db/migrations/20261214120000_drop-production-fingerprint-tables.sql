-- migrate:up
-- Preview and sample fingerprints now live only in the analyser's local
-- database (analyser/local_fingerprints.sql); production keeps the
-- "fingerprinted, by version" rows in the *_fingerprint_meta tables and the
-- uploaded matches. No backend code reads these tables any more. Dropping a
-- table unlinks its files, so this takes seconds and frees the disk space
-- at once. The policy on the sample table is dropped with it.

DROP TABLE IF EXISTS store__track_preview_fingerprint;
DROP TABLE IF EXISTS user_notification_audio_sample_fingerprint;

-- migrate:down
-- Recreate the tables empty, as they were before the drop. The fingerprints
-- themselves are not restored: they are in the analyser's local database.

CREATE TABLE store__track_preview_fingerprint (
  store__track_preview_id INTEGER NOT NULL
    REFERENCES store__track_preview (store__track_preview_id) ON DELETE CASCADE,
  store__track_preview_fingerprint_hash BIGINT NOT NULL,
  store__track_preview_fingerprint_position REAL,
  store__track_preview_fingerprint_frequency_bin SMALLINT
);
CREATE INDEX idx_store__track_preview_fingerprint_hash
  ON store__track_preview_fingerprint (store__track_preview_fingerprint_hash);
CREATE INDEX idx_store__track_preview_fingerprint_preview_id
  ON store__track_preview_fingerprint (store__track_preview_id);
GRANT SELECT ON store__track_preview_fingerprint TO fomoplayer_query;

CREATE TABLE user_notification_audio_sample_fingerprint (
  user_notification_audio_sample_id INTEGER NOT NULL
    REFERENCES user_notification_audio_sample (user_notification_audio_sample_id) ON DELETE CASCADE,
  user_notification_audio_sample_fingerprint_hash BIGINT NOT NULL,
  user_notification_audio_sample_fingerprint_position REAL,
  user_notification_audio_sample_fingerprint_frequency_bin SMALLINT
);
CREATE INDEX idx_user_notification_audio_sample_fingerprint_hash
  ON user_notification_audio_sample_fingerprint (user_notification_audio_sample_fingerprint_hash);
CREATE INDEX idx_user_notification_audio_sample_fingerprint_sample_id
  ON user_notification_audio_sample_fingerprint (user_notification_audio_sample_id);
ALTER TABLE user_notification_audio_sample_fingerprint ENABLE ROW LEVEL SECURITY;
CREATE POLICY query_user_notification_audio_sample_fingerprint ON user_notification_audio_sample_fingerprint
  FOR SELECT TO fomoplayer_query
  USING (user_notification_audio_sample_id IN (
    SELECT user_notification_audio_sample_id FROM user_notification_audio_sample
    WHERE meta_account_user_id = current_setting('app.current_user_id')::int
  ));
GRANT SELECT ON user_notification_audio_sample_fingerprint TO fomoplayer_query;
