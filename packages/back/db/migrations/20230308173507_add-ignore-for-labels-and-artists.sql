-- migrate:up
ALTER TABLE store__artist ADD COLUMN store__artist_ignored BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE store__artist ADD COLUMN store__artist_ignored_reason TEXT;
ALTER TABLE store__label ADD COLUMN store__label_ignored BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE store__label ADD COLUMN store__label_ignored_reason TEXT;

-- migrate:down
ALTER TABLE store__artist DROP COLUMN store__artist_ignored;
ALTER TABLE store__artist DROP COLUMN store__artist_ignored_reason;
ALTER TABLE store__label DROP COLUMN store__label_ignored;
ALTER TABLE store__label DROP COLUMN store__label_ignored_reason;
