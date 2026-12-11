-- migrate:up
UPDATE track
SET track_title = 'TITLE MISSING'
WHERE track_title = ''
;

ALTER TABLE track
  ADD CHECK (track_title <> '')
;

-- migrate:down
ALTER TABLE track
  DROP CONSTRAINT track_track_title_check
;

UPDATE track
SET track_title = ''
WHERE track_title = 'TITLE MISSING'
;
