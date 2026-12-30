-- migrate:up
ALTER TABLE cart ADD COLUMN cart_is_public BOOLEAN NOT NULL DEFAULT FALSE;

-- migrate:down
ALTER TABLE cart DROP COLUMN cart_is_public;
