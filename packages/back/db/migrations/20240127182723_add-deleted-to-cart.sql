-- migrate:up
ALTER TABLE cart DROP CONSTRAINT cart_cart_name_meta_account_user_id_key;
ALTER TABLE cart
  ADD COLUMN cart_deleted TIMESTAMPTZ;
;

-- migrate:down
ALTER TABLE cart DROP COLUMN cart_deleted;
 
