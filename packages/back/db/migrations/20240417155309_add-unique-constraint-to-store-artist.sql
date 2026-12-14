-- migrate:up
DELETE
FROM
  store__artist
WHERE store__artist_id NOT IN (SELECT MIN(store__artist_id) FROM store__artist GROUP BY artist_id, store_id)
;

ALTER TABLE store__artist
  ADD UNIQUE (store_id, artist_id)
;

-- migrate:down
ALTER TABLE store__artist DROP CONSTRAINT store__artist_store_id_artist_id_key;
