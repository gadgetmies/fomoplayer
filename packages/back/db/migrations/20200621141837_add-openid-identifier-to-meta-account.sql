-- migrate:up
ALTER TABLE meta_account ADD COLUMN meta_account_user_id_issuer TEXT;
ALTER TABLE meta_account ADD COLUMN meta_account_user_id_subject TEXT;

-- migrate:down
ALTER TABLE meta_account DROP COLUMN meta_account_user_id_subject;
ALTER TABLE meta_account DROP COLUMN meta_account_user_id_issuer;
