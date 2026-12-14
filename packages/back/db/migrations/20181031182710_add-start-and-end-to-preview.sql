-- migrate:up
alter table store__track_preview add column store__track_preview_start_ms integer;
alter table store__track_preview add column store__track_preview_end_ms integer;

-- migrate:down
alter table store__track_preview drop column store__track_preview_start_ms;
alter table store__track_preview drop column store__track_preview_end_ms;
