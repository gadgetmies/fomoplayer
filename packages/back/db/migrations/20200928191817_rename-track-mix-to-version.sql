-- migrate:up
ALTER TABLE track RENAME COLUMN track_mix TO track_version;

-- migrate:down
ALTER TABLE track RENAME COLUMN track_version TO track_mix;
