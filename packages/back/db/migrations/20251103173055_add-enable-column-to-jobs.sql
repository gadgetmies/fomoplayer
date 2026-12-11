-- migrate:up
ALTER TABLE job ADD COLUMN job_enabled BOOLEAN NOT NULL DEFAULT FALSE;

-- migrate:down
ALTER TABLE job DROP COLUMN job_enabled;
