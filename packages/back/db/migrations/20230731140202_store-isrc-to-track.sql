-- migrate:up
ALTER TABLE track ADD COLUMN track_isrc TEXT;

-- migrate:down
ALTER TABLE track DROP COLUMN track_isrc;
