-- migrate:up
ALTER TABLE store__track_preview_waveform
  ADD COLUMN store__track_preview_waveform_start_ms INTEGER;
ALTER TABLE store__track_preview_waveform
  ADD COLUMN store__track_preview_waveform_end_ms INTEGER;

-- migrate:down
ALTER TABLE store__track_preview_waveform
  DROP COLUMN store__track_preview_waveform_start_ms;
ALTER TABLE store__track_preview_waveform
  DROP COLUMN store__track_preview_waveform_end_ms;
