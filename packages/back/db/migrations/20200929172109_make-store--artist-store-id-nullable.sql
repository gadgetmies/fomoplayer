-- migrate:up
ALTER TABLE store__artist ALTER COLUMN store__artist_store_id DROP NOT NULL;

-- migrate:down
ALTER TABLE store__artist ALTER COLUMN store__artist_store_id SET NOT NULL;
