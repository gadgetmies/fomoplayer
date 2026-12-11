-- migrate:up
ALTER TABLE track ADD COLUMN track_isrc_update_time TIMESTAMP WITH TIME ZONE;

-- migrate:down
ALTER TABLE track DROP COLUMN track_isrc_update_time;
