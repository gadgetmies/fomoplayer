-- migrate:up
ALTER TABLE user_track_score_weight
  ADD UNIQUE (meta_account_user_id, user_track_score_weight_code);

-- migrate:down
ALTER TABLE user_track_score_weight
  DROP CONSTRAINT user_track_score_weight_meta_account_user_id_user_track_sco_key;
