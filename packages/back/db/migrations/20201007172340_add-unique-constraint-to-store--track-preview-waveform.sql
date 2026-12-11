-- migrate:up
ALTER TABLE store__track_preview_waveform
    ADD CONSTRAINT store__track_preview_waveform_store__track_preview_id_url_key UNIQUE (store__track_preview_id, store__track_preview_waveform_url);

-- migrate:down
ALTER TABLE store__track_preview_waveform
    DROP CONSTRAINT store__track_preview_waveform_store__track_preview_id_url_key;
