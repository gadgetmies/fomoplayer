-- migrate:up
-- The mislabeled-entity check now piggybacks on the Bandcamp watch fetch jobs
-- (classifying the page they already load), so the dedicated page-fetching
-- analysis job and its last-checked tracking table are no longer needed.
DROP TABLE IF EXISTS bandcamp_entity_check;
DELETE FROM job_schedule WHERE job_id = (SELECT job_id FROM job WHERE job_name = 'analyseBandcampMislabeled');
DELETE FROM job WHERE job_name = 'analyseBandcampMislabeled';

-- migrate:down
CREATE TABLE bandcamp_entity_check (
  bandcamp_entity_check_id SERIAL PRIMARY KEY,
  bandcamp_entity_check_entity_type TEXT NOT NULL CHECK (bandcamp_entity_check_entity_type IN ('artist', 'label')),
  bandcamp_entity_check_entity_id INTEGER NOT NULL,
  bandcamp_entity_check_checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (bandcamp_entity_check_entity_type, bandcamp_entity_check_entity_id)
);

INSERT INTO job (job_name) VALUES ('analyseBandcampMislabeled') ON CONFLICT (job_name) DO NOTHING;
INSERT INTO job_schedule (job_id, job_schedule)
SELECT job_id, '30 3 * * *'
FROM job
WHERE job_name = 'analyseBandcampMislabeled'
ON CONFLICT (job_id) DO NOTHING;
