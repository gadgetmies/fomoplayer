-- migrate:up
ALTER TABLE store__track_preview ADD COLUMN store__track_preview_missing BOOL NOT NULL DEFAULT FALSE;

-- migrate:down
ALTER TABLE store__track_preview DROP COLUMN store__track_preview_missing;
