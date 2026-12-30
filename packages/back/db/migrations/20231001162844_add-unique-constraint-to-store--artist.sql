-- migrate:up
ALTER TABLE store__artist ADD UNIQUE (artist_id, store_id);

-- migrate:down
ALTER TABLE store__artist DROP CONSTRAINT IF EXISTS store__artist_artist_id_store_id_key;
