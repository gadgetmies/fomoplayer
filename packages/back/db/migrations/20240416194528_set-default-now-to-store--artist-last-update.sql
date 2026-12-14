-- migrate:up
ALTER TABLE store__artist ALTER COLUMN store__artist_last_update SET DEFAULT NOW();

-- migrate:down
ALTER TABLE store__artist ALTER COLUMN store__artist_last_update DROP DEFAULT;
