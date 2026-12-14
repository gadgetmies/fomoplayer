-- migrate:up
ALTER TABLE store__artist ADD COLUMN store__artist_last_update TIMESTAMPTZ;
ALTER TABLE store__label ADD COLUMN store__label_last_update TIMESTAMPTZ;

-- migrate:down
ALTER TABLE store__artist DROP COLUMN store__artist_last_update;
ALTER TABLE store__label DROP COLUMN store__label_last_update;
