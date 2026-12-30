-- migrate:up
ALTER TABLE artist
    DROP CONSTRAINT artist_artist_name_key;

-- migrate:down
-- TODO: Need to merge artists before adding the constraint
-- ALTER TABLE artist
--     ADD CONSTRAINT artist_artist_name_key UNIQUE (artist_name);
