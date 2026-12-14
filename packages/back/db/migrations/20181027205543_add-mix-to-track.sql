-- migrate:up
alter table track add column track_mix text;

-- migrate:down
alter table track drop column track_mix;
