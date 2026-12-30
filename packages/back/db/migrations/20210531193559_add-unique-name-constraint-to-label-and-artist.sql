-- migrate:up
ALTER TABLE artist
  ADD UNIQUE (artist_name);
ALTER TABLE label
  ADD UNIQUE (label_name);

-- migrate:down
ALTER TABLE artist
  DROP CONSTRAINT artist_artist_name_key;
ALTER TABLE label
  DROP CONSTRAINT label_label_name_key;
