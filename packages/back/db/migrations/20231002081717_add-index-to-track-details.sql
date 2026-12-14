-- migrate:up
ALTER TABLE track_details ADD COLUMN track_details_id SERIAL PRIMARY KEY;

-- migrate:down
ALTER TABLE track_details DROP COLUMN track_details_id;
