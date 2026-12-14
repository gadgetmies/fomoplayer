-- migrate:up
ALTER TABLE user_search_notification
    ADD COLUMN user_search_notification_tracks BIGINT[];

UPDATE user_search_notification u
SET user_search_notification_tracks = t.ids
FROM (SELECT user_search_notification_id, array_agg(track_id) AS ids
      FROM user_search_notification__track
      GROUP BY user_search_notification_id) t
WHERE t.user_search_notification_id = u.user_search_notification_id;

DROP TABLE user_search_notification__track;

-- migrate:down
CREATE TABLE user_search_notification__track
(
    user_search_notification_id INTEGER NOT NULL REFERENCES user_search_notification (user_search_notification_id) ON DELETE CASCADE,
    track_id                    INTEGER NOT NULL REFERENCES track (track_id) ON DELETE CASCADE,
    UNIQUE (user_search_notification_id, track_id)
);

INSERT INTO user_search_notification__track (user_search_notification_id, track_id)
SELECT user_search_notification_id, unnest(user_search_notification_tracks) FROM user_search_notification;

ALTER TABLE user_search_notification DROP COLUMN user_search_notification_tracks;
