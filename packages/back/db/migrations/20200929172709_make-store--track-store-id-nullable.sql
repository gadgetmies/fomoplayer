-- migrate:up
ALTER TABLE store__track ALTER COLUMN store__track_store_id DROP NOT NULL;

-- migrate:down
ALTER TABLE store__track ALTER COLUMN store__track_store_id SET NOT NULL;
