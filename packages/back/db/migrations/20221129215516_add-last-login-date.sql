-- migrate:up
ALTER TABLE meta_account ADD COLUMN meta_account_last_login timestamptz;

-- migrate:down
ALTER TABLE meta_account DROP COLUMN meta_account_last_login;
