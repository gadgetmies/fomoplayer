-- migrate:up
ALTER TABLE user_notification_audio_sample
    ADD COLUMN user_notification_audio_sample_filename TEXT;


-- migrate:down
ALTER TABLE user_notification_audio_sample
    DROP COLUMN IF EXISTS user_notification_audio_sample_filename;

