-- migrate:up
ALTER TABLE release ADD COLUMN release_isrc TEXT UNIQUE;
ALTER TABLE release ADD COLUMN release_catalog_number TEXT;
ALTER TABLE track DROP COLUMN track_isrc;

-- migrate:down
ALTER TABLE release DROP COLUMN release_isrc;
ALTER TABLE release DROP COLUMN release_catalog_number;
ALTER TABLE track ADD COLUMN track_isrc TEXT;
