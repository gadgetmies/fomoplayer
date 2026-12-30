-- migrate:up
ALTER TABLE store__artist DROP CONSTRAINT store__artist_artist_id_store_id_key;

-- migrate:down
ALTER TABLE store__artist ADD UNIQUE (store_id, artist_id);
