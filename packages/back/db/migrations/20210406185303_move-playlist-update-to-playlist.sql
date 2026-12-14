-- migrate:up
ALTER TABLE playlist
    ADD COLUMN playlist_last_update TIMESTAMPTZ;

UPDATE playlist p
SET playlist_last_update = (SELECT MAX(user__playlist_watch_last_update)
                            FROM user__playlist_watch upw
                            WHERE p.playlist_id = upw.playlist_id);

ALTER TABLE user__playlist_watch DROP COLUMN user__playlist_watch_last_update;

-- migrate:down
ALTER TABLE user__playlist_watch ADD COLUMN user__playlist_watch_last_update TIMESTAMPTZ;

UPDATE user__playlist_watch upw
SET user__playlist_watch_last_update = (SELECT MAX(playlist_last_update)
                            FROM playlist p
                            WHERE p.playlist_id = upw.playlist_id);

ALTER TABLE playlist
    DROP COLUMN playlist_last_update;
