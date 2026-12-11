-- migrate:up
alter table track
  add column track_duration_ms integer;

-- migrate:down
alter table track
  drop column track_duration_ms;
