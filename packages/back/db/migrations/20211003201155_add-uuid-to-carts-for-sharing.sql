-- migrate:up
ALTER TABLE cart ADD COLUMN cart_uuid uuid DEFAULT uuid_generate_v4();

-- migrate:down
ALTER TABLE cart DROP COLUMN cart_uuid;
