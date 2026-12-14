-- migrate:up
-- Narrow the fingerprint columns to what their values need, to shrink the
-- largest table in the database (848 million rows, 69 GB in production on
-- 2026-12-01) by about a fifth:
--
-- - the id column takes the parent's type: store__track_preview_id and
--   user_notification_audio_sample_id are INTEGER in their own tables;
-- - positions are seconds within a track (at most ~1200 s), and REAL keeps
--   them to about 0.0001 s, far finer than the matcher's 0.5 s buckets;
-- - frequency bins are Panako bins below 512, so SMALLINT;
-- - the *_created_at columns have no reader; the meta tables keep
--   *_extracted_at.
--
-- Hashes stay BIGINT: Panako hashes exceed 2^31.
--
-- In production the preview table is rewritten out of band first, with
-- migrations/manual/narrow-fingerprint-columns.sql, because an in-place
-- rewrite needs hours, its indexes rebuilt, and more free disk than one
-- transaction would leave. Every step below is skipped when its column already
-- has the narrow type, and the migration refuses to rewrite a large table, so
-- a deploy can never start that rewrite by accident.

DO $$
DECLARE
  preview_table_rows BIGINT;
BEGIN
  IF (SELECT data_type FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = 'store__track_preview_fingerprint'
        AND column_name = 'store__track_preview_fingerprint_position') <> 'real' THEN
    SELECT reltuples::BIGINT INTO preview_table_rows
    FROM pg_class WHERE oid = 'store__track_preview_fingerprint'::regclass;
    IF preview_table_rows > 1000000 THEN
      RAISE EXCEPTION 'store__track_preview_fingerprint has about % rows: run migrations/manual/narrow-fingerprint-columns.sql first',
        preview_table_rows;
    END IF;

    ALTER TABLE store__track_preview_fingerprint
      DROP COLUMN IF EXISTS store__track_preview_fingerprint_created_at,
      ALTER COLUMN store__track_preview_id TYPE INTEGER,
      ALTER COLUMN store__track_preview_fingerprint_position TYPE REAL,
      ALTER COLUMN store__track_preview_fingerprint_frequency_bin TYPE SMALLINT;
  END IF;

  IF (SELECT data_type FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = 'user_notification_audio_sample_fingerprint'
        AND column_name = 'user_notification_audio_sample_fingerprint_position') <> 'real' THEN
    -- A column a policy refers to cannot change type, so the read-only
    -- query role's policy (20260427120000-add-query-rls) is recreated around it.
    DROP POLICY IF EXISTS query_user_notification_audio_sample_fingerprint
      ON user_notification_audio_sample_fingerprint;

    ALTER TABLE user_notification_audio_sample_fingerprint
      DROP COLUMN IF EXISTS user_notification_audio_sample_fingerprint_created_at,
      ALTER COLUMN user_notification_audio_sample_id TYPE INTEGER,
      ALTER COLUMN user_notification_audio_sample_fingerprint_position TYPE REAL,
      ALTER COLUMN user_notification_audio_sample_fingerprint_frequency_bin TYPE SMALLINT;

    CREATE POLICY query_user_notification_audio_sample_fingerprint ON user_notification_audio_sample_fingerprint
      FOR SELECT TO fomoplayer_query
      USING (user_notification_audio_sample_id IN (
        SELECT user_notification_audio_sample_id FROM user_notification_audio_sample
        WHERE meta_account_user_id = current_setting('app.current_user_id')::int
      ));
  END IF;
END
$$;

-- migrate:down
-- Restore the original fingerprint column types. The *_created_at columns come
-- back with the time of this migration, since the original values are gone.

DROP POLICY IF EXISTS query_user_notification_audio_sample_fingerprint
  ON user_notification_audio_sample_fingerprint;

ALTER TABLE user_notification_audio_sample_fingerprint
  ALTER COLUMN user_notification_audio_sample_id TYPE BIGINT,
  ALTER COLUMN user_notification_audio_sample_fingerprint_position TYPE DOUBLE PRECISION,
  ALTER COLUMN user_notification_audio_sample_fingerprint_frequency_bin TYPE INTEGER,
  ADD COLUMN user_notification_audio_sample_fingerprint_created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE POLICY query_user_notification_audio_sample_fingerprint ON user_notification_audio_sample_fingerprint
  FOR SELECT TO fomoplayer_query
  USING (user_notification_audio_sample_id IN (
    SELECT user_notification_audio_sample_id FROM user_notification_audio_sample
    WHERE meta_account_user_id = current_setting('app.current_user_id')::int
  ));

ALTER TABLE store__track_preview_fingerprint
  ALTER COLUMN store__track_preview_id TYPE BIGINT,
  ALTER COLUMN store__track_preview_fingerprint_position TYPE DOUBLE PRECISION,
  ALTER COLUMN store__track_preview_fingerprint_frequency_bin TYPE INTEGER,
  ADD COLUMN store__track_preview_fingerprint_created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
