-- migrate:up
CREATE TABLE source
(
  source_id      SERIAL PRIMARY KEY,
  source_details JSONB
);

alter table track drop column track_source;
alter table track add column source_id integer REFERENCES source(source_id);

alter table artist drop column artist_source;
alter table artist add column source_id integer REFERENCES source(source_id);

alter table release drop column release_source;
alter table release add column source_id integer REFERENCES source(source_id);

alter table label drop column label_source;
alter table label add column source_id integer REFERENCES source(source_id);

alter table store__track drop column store__track_source;
alter table store__track add column source_id integer REFERENCES source(source_id);

alter table store__release drop column store__release_source;
alter table store__release add column source_id integer REFERENCES source(source_id);

alter table store__label drop column store__label_source;
alter table store__label add column source_id integer REFERENCES source(source_id);

alter table store__artist drop column store__artist_source;
alter table store__artist add column source_id integer REFERENCES source(source_id);

alter table store__track_preview drop column store__track_preview_source;
alter table store__track_preview add column source_id integer REFERENCES source(source_id);

alter table store__track_preview_waveform drop column store__track_preview_waveform_source;
alter table store__track_preview_waveform add column source_id integer REFERENCES source(source_id);

alter table user__track drop column user__track_source;
alter table user__track add column source_id integer REFERENCES source(source_id);

alter table track__key drop column track__key_source;
alter table track__key add column source_id integer REFERENCES source(source_id);

-- migrate:down
-- This should be in sync with 20210424205438-add-added-by-for-store-tracks-up.sql
ALTER TABLE store__track
  ADD COLUMN store__track_source JSONB;
ALTER TABLE store__track
  DROP COLUMN source_id;
ALTER TABLE store__artist
  ADD COLUMN store__artist_source JSONB;
ALTER TABLE store__artist
  DROP COLUMN source_id;
ALTER TABLE store__label
  ADD COLUMN store__label_source JSONB;
ALTER TABLE store__label
  DROP COLUMN source_id;
ALTER TABLE track
  ADD COLUMN track_source JSONB;
ALTER TABLE track
  DROP COLUMN source_id;
ALTER TABLE artist
  ADD COLUMN artist_source JSONB;
ALTER TABLE artist
  DROP COLUMN source_id;
ALTER TABLE label
  ADD COLUMN label_source JSONB;
ALTER TABLE label
  DROP COLUMN source_id;
ALTER TABLE user__track
  ADD COLUMN user__track_source JSONB;
ALTER TABLE user__track
  DROP COLUMN source_id;
ALTER TABLE store__track_preview_waveform
  ADD COLUMN store__track_preview_waveform_source JSONB;
ALTER TABLE store__track_preview_waveform
  DROP COLUMN source_id;
ALTER TABLE store__track_preview
  ADD COLUMN store__track_preview_source JSONB;
ALTER TABLE store__track_preview
  DROP COLUMN source_id;
ALTER TABLE release
  ADD COLUMN release_source JSONB;
ALTER TABLE release
  DROP COLUMN source_id;
ALTER TABLE store__release
  ADD COLUMN store__release_source JSONB;
ALTER TABLE store__release
  DROP COLUMN source_id;
ALTER TABLE track__key
  ADD COLUMN track__key_source JSONB;
ALTER TABLE track__key
  DROP COLUMN source_id;

DROP TABLE source;
