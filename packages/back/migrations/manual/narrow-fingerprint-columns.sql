-- narrow-fingerprint-columns.sql
--
-- One-shot operator script for production. It narrows the columns of
-- store__track_preview_fingerprint exactly as migration
-- 20261201120000-narrow-fingerprint-columns does, so that migration is a no-op
-- for this table when it is deployed afterwards (it refuses to rewrite a large
-- table itself). Safe to rerun: a finished step is skipped or repeated, and
-- step 2 does not rewrite again once the types are narrow.
--
-- Why out of band, and in steps
-- -----------------------------
-- A single ALTER TABLE would hold the table's exclusive lock for the whole
-- rewrite and keep the old copy (55 GB of rows + 13.7 GB of indexes on
-- 2026-12-01) until it commits, while it writes the new rows, sorts for two
-- index builds and validates the foreign key. Here each step commits on its
-- own (psql autocommit), so the old indexes are gone before the rewrite and
-- the old rows are gone before the index builds:
--
--   step                      peak extra disk     table usable?
--   1 drop FK + indexes       none (frees ~14 GB)  yes, but matching is slow
--   2 rewrite rows            + ~42 GB new rows    no (exclusive lock)
--   3 rebuild two indexes     + sort space, ~15 GB  writes wait
--   4 FK NOT VALID + VALIDATE none                 yes
--
-- Measured on 2026-12-01: 79.4 GB used of the 150 GB volume, so step 2 peaks
-- near 108 GB.
--
-- Before running
-- --------------
-- 1. Backups: every Railway backup that still holds the old rows bills them
--    (about 69 GB) until it expires: 6 days for daily, 27 for weekly, 89 for
--    monthly backups. Check the pgvector service's Backups tab first.
-- 2. Pause the analyser's fingerprint uploads (tmux prefix P, or stop the
--    drain), so nothing waits on the lock or times out against it.
-- 3. Run with psql against the pgvector DATABASE_URL, in tmux, since steps
--    2 and 3 take a long time:
--      psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f narrow-fingerprint-columns.sql
--
-- After running
-- -------------
-- Deploy the branch: migration 20261201120000 then narrows the small
-- user_notification_audio_sample_fingerprint table and skips this one.

\timing on
SET statement_timeout = 0;
SET lock_timeout = '1min';
SET maintenance_work_mem = '256MB';
-- Production caps temporary files at 100 MB (temp_file_limit in its
-- configuration file); sorting 870 million keys for an index needs about 20 GB.
SET temp_file_limit = '40GB';
-- Railway's container has a small /dev/shm: parallel maintenance fails there.
SET max_parallel_maintenance_workers = 0;

\echo Step 1: drop the foreign key and the indexes
ALTER TABLE store__track_preview_fingerprint
  DROP CONSTRAINT IF EXISTS store__track_preview_fingerprint_store__track_preview_id_fkey;
DROP INDEX IF EXISTS idx_store__track_preview_fingerprint_hash;
DROP INDEX IF EXISTS idx_store__track_preview_fingerprint_preview_id;

\echo Step 2: rewrite the rows with the narrow types
-- An ALTER to the type a column already has does not rewrite the table, so a
-- rerun after this step passes through quickly.
ALTER TABLE store__track_preview_fingerprint
  DROP COLUMN IF EXISTS store__track_preview_fingerprint_created_at,
  ALTER COLUMN store__track_preview_id TYPE INTEGER,
  ALTER COLUMN store__track_preview_fingerprint_position TYPE REAL,
  ALTER COLUMN store__track_preview_fingerprint_frequency_bin TYPE SMALLINT;

\echo Step 3: rebuild the indexes
CREATE INDEX IF NOT EXISTS idx_store__track_preview_fingerprint_hash
  ON store__track_preview_fingerprint (store__track_preview_fingerprint_hash);
CREATE INDEX IF NOT EXISTS idx_store__track_preview_fingerprint_preview_id
  ON store__track_preview_fingerprint (store__track_preview_id);

\echo Step 4: restore the foreign key without blocking writes while it is checked
ALTER TABLE store__track_preview_fingerprint
  DROP CONSTRAINT IF EXISTS store__track_preview_fingerprint_store__track_preview_id_fkey;
ALTER TABLE store__track_preview_fingerprint
  ADD CONSTRAINT store__track_preview_fingerprint_store__track_preview_id_fkey
  FOREIGN KEY (store__track_preview_id) REFERENCES store__track_preview (store__track_preview_id)
  ON DELETE CASCADE NOT VALID;
ALTER TABLE store__track_preview_fingerprint
  VALIDATE CONSTRAINT store__track_preview_fingerprint_store__track_preview_id_fkey;

\echo Step 5: refresh statistics and the visibility map
VACUUM (ANALYZE, PARALLEL 0) store__track_preview_fingerprint;

SELECT pg_size_pretty(pg_relation_size('store__track_preview_fingerprint')) AS rows_size,
       pg_size_pretty(pg_indexes_size('store__track_preview_fingerprint')) AS indexes_size;
