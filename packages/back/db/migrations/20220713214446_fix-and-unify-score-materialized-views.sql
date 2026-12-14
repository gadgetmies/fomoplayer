-- migrate:up
DROP MATERIALIZED VIEW IF EXISTS track_date_released_score;
CREATE MATERIALIZED VIEW track_date_released_score AS
SELECT
    track.track_id
  , GREATEST(0, DATE_PART('days'::TEXT, NOW() - MAX(store__track.store__track_released)::TIMESTAMP WITH TIME ZONE))::NUMERIC AS score
FROM
    track
        JOIN store__track USING (track_id)
GROUP BY
    track.track_id;
REFRESH MATERIALIZED VIEW track_date_released_score;

DROP MATERIALIZED VIEW IF EXISTS track_date_added_score;
CREATE MATERIALIZED VIEW track_date_added_score AS
SELECT
    track.track_id
  , DATE_PART('days', NOW() - track.track_added)::NUMERIC AS score
FROM
    track;
REFRESH MATERIALIZED VIEW track_date_added_score;

DROP MATERIALIZED VIEW IF EXISTS track_date_published_score;
CREATE MATERIALIZED VIEW track_date_published_score AS
SELECT
    track.track_id
  , GREATEST(0, DATE_PART('days',
              NOW() - MIN(store__track.store__track_published)::TIMESTAMP WITH TIME ZONE))::NUMERIC AS score
FROM
    track
        JOIN store__track USING (track_id)
GROUP BY
    track.track_id;
REFRESH MATERIALIZED VIEW track_date_published_score;

-- migrate:down
DROP materialized view IF EXISTS track_date_published_score;
create materialized view track_date_published_score as
SELECT track.track_id,
       date_part('days'::text,
                 now() - min(store__track.store__track_published)::timestamp with time zone)::numeric AS score
FROM track
         JOIN store__track USING (track_id)
GROUP BY track.track_id;
REFRESH MATERIALIZED VIEW track_date_published_score;

DROP materialized view IF EXISTS track_date_added_score;
create materialized view track_date_added_score as
SELECT track.track_id,
       60::numeric -
       LEAST(60::double precision, date_part('days'::text, now() - LEAST(now(), track.track_added)))::numeric AS score
FROM track;
REFRESH materialized view track_date_added_score;

DROP materialized view IF EXISTS track_date_released_score;
create materialized view track_date_released_score as
SELECT track.track_id,
       60::numeric - LEAST(60::double precision, date_part('days'::text, now() - LEAST(now(),
                                                                                       min(store__track.store__track_released)::timestamp with time zone)))::numeric AS score
FROM track
         JOIN store__track USING (track_id)
GROUP BY track.track_id;
REFRESH MATERIALIZED VIEW track_date_released_score;
