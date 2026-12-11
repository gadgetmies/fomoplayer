-- migrate:up
ALTER TABLE source ADD COLUMN source_added TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- migrate:down
ALTER TABLE source DROP COLUMN source_added;
