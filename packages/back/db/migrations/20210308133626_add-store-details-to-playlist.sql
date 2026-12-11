-- migrate:up
ALTER TABLE playlist ADD COLUMN playlist_store_details JSON;

-- migrate:down
ALTER TABLE playlist DROP COLUMN playlist_store_details;
