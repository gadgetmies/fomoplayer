-- migrate:up
ALTER TABLE store__track DROP CONSTRAINT store__track_store__track_store_id_key;

-- migrate:down
ALTER TABLE store__track
    ADD CONSTRAINT store__track_store__track_store_id_key UNIQUE (store__track_store_id);
