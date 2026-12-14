-- migrate:up
ALTER TABLE store_playlist_type
  ADD COLUMN store_playlist_type_priority INTEGER NOT NULL DEFAULT 1;

-- migrate:down
ALTER TABLE store_playlist_type
  DROP COLUMN store_playlist_type_priority;
