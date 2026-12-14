-- migrate:up
ALTER TABLE store__track_preview DROP COLUMN store__track_preview_track_duration_ms;

-- migrate:down
ALTER TABLE store__track_preview ADD COLUMN store__track_preview_track_duration_ms INTEGER;
