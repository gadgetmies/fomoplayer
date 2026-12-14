-- migrate:up
ALTER TABLE store__artist_watch DROP COLUMN store__artist_watch_last_update;
ALTER TABLE store__label_watch DROP COLUMN store__label_watch_last_update;

-- migrate:down
ALTER TABLE store__artist_watch ADD COLUMN store__artist_watch_last_update TIMESTAMPTZ;
ALTER TABLE store__label_watch ADD COLUMN store__label_watch_last_update TIMESTAMPTZ;
