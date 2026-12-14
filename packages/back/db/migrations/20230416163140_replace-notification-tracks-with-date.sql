-- migrate:up
ALTER TABLE user_search_notification DROP COLUMN user_search_notification_tracks;

-- migrate:down
ALTER TABLE user_search_notification ADD COLUMN user_search_notification_tracks BIGINT[];
