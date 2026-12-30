-- migrate:up
alter table store__track add unique (store__track_store_id, store_id, track_id);

-- migrate:down
alter table store__track drop constraint store__track_store__track_store_id_store_id_track_id_key;
