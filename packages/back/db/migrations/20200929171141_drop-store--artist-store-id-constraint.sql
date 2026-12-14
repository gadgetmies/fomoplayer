-- migrate:up
ALTER TABLE store__artist DROP CONSTRAINT store__artist_store__artist_store_id_key;

-- migrate:down
ALTER TABLE store__artist ADD CONSTRAINT store__artist_store__artist_store_id_key UNIQUE (store__artist_store_id);
