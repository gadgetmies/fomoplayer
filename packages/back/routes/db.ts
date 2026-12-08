import fomoplayerShared = require('fomoplayer_shared')
import sql from 'sql-template-strings'
import * as R from 'ramda'
import BPromise = require('bluebird')
import config = require('../config')
const { cryptoKey } = config

const pg = fomoplayerShared.db.pg
const logger = fomoplayerShared.logger(__filename)

export interface LongestPreview {
  url: string | null
  previewId: number
}

export const queryLongestPreviewForTrack = (
  id: number | string,
  stores: string[] | null | undefined,
  format: string,
  skip: number | string | undefined,
) =>
  pg
    .queryRowsAsync<LongestPreview>(
      // language=PostgreSQL
      sql`-- queryLongestPreviewForTrack
SELECT
  store__track_preview_url AS url
, store__track_preview_id  AS "previewId"
FROM
  store__track_preview
  NATURAL JOIN
    store__track
  NATURAL JOIN
    store
WHERE
    track_id = ${id} AND 
    store__track_preview_format = ${format} AND
    (${stores} :: TEXT IS NULL OR LOWER(store_name) = ANY(${stores}))
ORDER BY
  store__track_preview_end_ms - store__track_preview_start_ms DESC NULLS LAST
OFFSET ${skip} LIMIT 1;
`,
    )
    .then((rows) => R.head(rows) as LongestPreview)

export interface ArtistOrLabelMatch {
  id: number
  label: string
  type: 'artist' | 'label'
  stores: string[]
}

export const searchForArtistsAndLabels = (query: string, stores: string[] | null | undefined) =>
  pg.queryRowsAsync<ArtistOrLabelMatch>(
    // language=PostgreSQL
    sql`-- searchForArtistsAndLabels
WITH
  query AS (SELECT websearch_to_tsquery('simple', unaccent(${query})) AS query)
SELECT
  id
, label
, type
, stores
FROM
  (SELECT
     artist_id             AS id
   , artist_name           AS label
   , 'artist'              AS type
   , ARRAY_AGG(LOWER(store_name)) AS stores
   FROM
     artist
     NATURAL JOIN store__artist
     NATURAL JOIN store
   WHERE ${stores} :: TEXT IS NULL OR LOWER(store_name) = ANY(${stores})
   GROUP BY
     artist_id, artist_name
   HAVING
       to_tsvector(
           'simple'
         , unaccent(
               artist_name)) @@ (
         SELECT
           query
         FROM query)) AS artists
UNION ALL
(SELECT
   label_id   AS id
 , label_name AS label
 , 'label'    AS type
 , ARRAY_AGG(LOWER(store_name))
 FROM
   label
   NATURAL JOIN store__label
   NATURAL JOIN store
 WHERE ${stores} :: TEXT IS NULL OR LOWER(store_name) = ANY(${stores})
 GROUP BY
   label_id, label_name
 HAVING
     to_tsvector(
         'simple'
       , unaccent(
             label_name)) @@ (
       SELECT
         query
       FROM query))`,
  )

export const queryCartDetailsByUuid = async (uuid: string) => {
  const [details] = await pg.queryRowsAsync<{ id: number; isPublic: boolean } | undefined>(
    // language=PostgreSQL
    sql`-- queryCartDetailsByUuid
SELECT cart_id AS "id", cart_is_public AS "isPublic"
FROM cart
WHERE cart_uuid = ${uuid}`,
  )

  return details
}

export const verifyEmail = async (verificationCode: string) => {
  await BPromise.using(pg.getTransaction(), async (tx) => {
    const { rowCount } = await tx.queryAsync(
      // language=PostgreSQL
      sql`-- verifyEmail
      UPDATE meta_account_email
      SET meta_account_email_verified = TRUE
      WHERE meta_account_email_verification_code = ${verificationCode}
      `,
    )

    if (rowCount !== 1) {
      if (rowCount === 0) {
        throw new Error(`Invalid verification code`)
      } else {
        logger.error(`Email verification would update multiple rows!`, { rowCount })
        throw new Error('Email verification failed')
      }
    }
  })
}

export const upsertUserAuthorizationTokens = async (
  userId: number,
  storeName: string,
  accessToken: string,
  refreshToken: string,
  expires: number | string,
  scopes: string[],
) => {
  await pg.queryAsync(
    // language=PostgreSQL
    sql`-- setUserAuthorizationTokens
    INSERT
    INTO user__store_authorization ( meta_account_user_id, store_id, user__store_authorization_access_token
                                   , user__store_authorization_refresh_token, user__store_authorization_expires
                                   , user__store_authorization_scopes)
    SELECT ${userId}
         , store_id
         , pgp_sym_encrypt(${accessToken}, ${cryptoKey})
         , pgp_sym_encrypt(${refreshToken}, ${cryptoKey})
         , NOW() + ${`${expires} seconds`}::INTERVAL
         , ${scopes}
    FROM
      store
    WHERE store_name = ${storeName}
    ON CONFLICT ON CONSTRAINT user__store_authorization_meta_account_user_id_store_id_key
      DO UPDATE SET user__store_authorization_access_token  = EXCLUDED.user__store_authorization_access_token
                  , user__store_authorization_refresh_token = EXCLUDED.user__store_authorization_refresh_token
                  , user__store_authorization_expires       = EXCLUDED.user__store_authorization_expires
                  , user__store_authorization_scopes        = EXCLUDED.user__store_authorization_scopes`,
  )
}

export interface UserStoreAuthorization {
  access_token: string
  refresh_token: string
  expires: Date
  scopes: string[]
}

export const queryAuthorization = async (userId: number) => {
  const res = await pg.queryRowsAsync<UserStoreAuthorization>(
    // language=PostgreSQL
    sql`-- queryAuthorization
    SELECT pgp_sym_decrypt(user__store_authorization_access_token, ${cryptoKey})  AS access_token
         , pgp_sym_decrypt(user__store_authorization_refresh_token, ${cryptoKey}) AS refresh_token
         , user__store_authorization_expires                                      AS expires
         , user__store_authorization_scopes                                       AS scopes
    FROM
      user__store_authorization
    WHERE meta_account_user_id = ${userId}
      AND store_id = (SELECT store_id FROM store WHERE store_name = 'Spotify')
    `,
  )

  if (res.length === 0) {
    throw new Error('Cannot synchronise the cart as user has not granted Spotify access')
  } else {
    if (res.length > 1) {
      logger.error('User has multiple active Spotify authorizations')
    }

    return res[0]
  }
}

export const queryEmbedding = async (trackId: number | string) => {
  const res = await pg.queryRowsAsync<{ embedding: string }>(
    // language=PostgreSQL
    sql`SELECT store__track_preview_embedding as embedding
FROM
  store__track_preview_embedding
  NATURAL JOIN store__track_preview
  NATURAL JOIN store__track
WHERE track_id = ${trackId}
`,
  )
  return res[0]?.embedding
}

export const queryAccountCount = async () => {
  const res = await pg.queryRowsAsync<{ count: string }>(
    // language=PostgreSQL
    sql`SELECT COUNT(*) AS count FROM meta_account`,
  )

  return Number(res[0].count)
}

export const consumeHandoffJti = async (jti: string, expiresAt: Date | number | string) => {
  const [inserted] = await pg.queryRowsAsync<{ auth_handoff_jti_value: string }>(
    // language=PostgreSQL
    sql`INSERT INTO auth_handoff_jti
        (auth_handoff_jti_value, auth_handoff_jti_expires_at)
        VALUES (${jti}, ${expiresAt})
        ON CONFLICT (auth_handoff_jti_value) DO NOTHING
        RETURNING auth_handoff_jti_value`,
  )
  return Boolean(inserted)
}

export const addEmailToWaitingList = async (email: string) => {
  await pg.queryRowsAsync(
    // language=PostgreSQL
    sql`INSERT INTO waiting_list (waiting_list_email) VALUES (${email}) ON CONFLICT DO NOTHING`,
  )
}

export const queryGenres = () =>
  pg.queryRowsAsync<{ id: number; name: string }>(
    // language=PostgreSQL
    sql`SELECT genre_id AS id, genre_name AS name FROM genre ORDER BY genre_name`,
  )
