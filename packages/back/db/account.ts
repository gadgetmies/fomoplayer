'use strict'

import sql from 'sql-template-strings'
import shared = require('fomoplayer_shared')
const pgrm = shared.db.pg

interface AccountIdRow {
  id: number
}

interface AccountIdentifierRow extends AccountIdRow {
  details: unknown
}

interface AccountRow extends AccountIdentifierRow {
  oidcSubjects: string[]
}

interface AccountAPI {
  authenticate: (username: string, password: string) => Promise<AccountIdRow | false>
  findByUserId: (id: number) => Promise<AccountRow>
  findByIdentifier: (issuer: string, subject: string) => Promise<AccountIdentifierRow | undefined>
  findOrCreateByIdentifier: (issuer: string, subject: string) => Promise<AccountIdentifierRow | AccountIdRow>
  initializeNewUser: (userId: number) => Promise<void>
  queryInviteExists: (inviteCode: string) => Promise<boolean | undefined>
  deleteInviteCode: (inviteCode: string) => Promise<number | null>
}

const accountAPI: AccountAPI = {
  authenticate: async (username, password) => {
    const result = await pgrm.queryAsync<AccountIdRow>(
      //language=PostgreSQL
      sql`SELECT meta_account_user_id AS id
              FROM meta_account
                       NATURAL JOIN meta_account__authentication_method_details
                       NATURAL JOIN authentication_method
              WHERE authentication_method_code = 'email'
                AND meta_account__authentication_method_details_details ->> 'username' = lower(${username})
                AND meta_account__authentication_method_details_details ->> 'password' =
                    crypt(${password}, meta_account__authentication_method_details_details ->> 'password')`,
    )
    if (result.rowCount === 1) {
      return result.rows[0]
    } else {
      return false
    }
  },
  findByUserId: async (id) => {
    const [details] = await pgrm.queryRowsAsync<AccountRow>(
      //language=PostgreSQL
      sql`SELECT ma.meta_account_user_id AS id,
       ma.meta_account_details AS details,
       COALESCE(
         (SELECT array_agg(d.meta_account__authentication_method_details_details ->> 'subject')
          FROM meta_account__authentication_method_details d
                   JOIN authentication_method am
                        ON am.authentication_method_id = d.authentication_method_id
                            AND am.authentication_method_code = 'oidc'
          WHERE d.meta_account_user_id = ma.meta_account_user_id
            AND (d.meta_account__authentication_method_details_details ->> 'subject') IS NOT NULL),
         ARRAY [] :: TEXT[]
       ) AS "oidcSubjects"
FROM meta_account ma
WHERE ma.meta_account_user_id = ${id}`,
    )
    if (!details) {
      throw new Error(`User not found with id: ${id}`)
    }
    return details
  },
  findByIdentifier: async (issuer, subject) => {
    const [details] = await pgrm.queryRowsAsync<AccountIdentifierRow>(
      //language=PostgreSQL
      sql`SELECT meta_account_user_id AS id,
       meta_account_details AS details
FROM meta_account
         NATURAL JOIN meta_account__authentication_method_details
         NATURAL JOIN authentication_method
WHERE authentication_method_code = 'oidc'
  AND meta_account__authentication_method_details_details ->> 'issuer' = ${issuer}
  AND meta_account__authentication_method_details_details ->> 'subject' = ${subject}
      `,
    )
    return details
  },
  findOrCreateByIdentifier: async (issuer, subject) => {
    if (!issuer || !subject) {
      throw new Error('OICD issuer or subject not set!')
    }
    const issuerWithoutProtocol = issuer.replace('https://', '')
    const existingUser = await accountAPI.findByIdentifier(issuerWithoutProtocol, subject)
    if (existingUser) {
      return existingUser
    } else {
      const [newUser] = await pgrm.queryRowsAsync<AccountIdRow>(
        //language=PostgreSQL
        sql`WITH account AS (INSERT INTO meta_account DEFAULT VALUES
    RETURNING meta_account_user_id)
INSERT
INTO meta_account__authentication_method_details (meta_account_user_id, authentication_method_id,
                                                  meta_account__authentication_method_details_details)
SELECT meta_account_user_id,
       authentication_method_id,
       json_build_object('issuer', ${issuer} :: TEXT, 'subject', ${subject} :: TEXT)
FROM account,
     authentication_method
WHERE authentication_method_code = 'oidc'
RETURNING meta_account_user_id AS id
        `,
      )

      const id = newUser.id
      await accountAPI.initializeNewUser(id)

      return newUser
    }
  },
  initializeNewUser: async (userId) => {
    await pgrm.queryRowsAsync(
      // language=PostgreSQL
      sql`-- insert default weights 
      INSERT INTO user_track_score_weight
      (user_track_score_weight_multiplier, user_track_score_weight_code, meta_account_user_id)
      VALUES (1, 'label', ${userId}),
             (5, 'artist', ${userId}),
             (1, 'label_follow', ${userId}),
             (5, 'artist_follow', ${userId}),
             (1, 'artist_collaboration', ${userId}),
             (0.1, 'label_affinity', ${userId}),
             (-0.1, 'date_published', ${userId}),
             (-0.1, 'date_released', ${userId}),
             (-0.1, 'date_added', ${userId})
      `,
    )

    await pgrm.queryRowsAsync(
      // language=PostgreSQL
      sql`-- Add default carts
      INSERT INTO cart
          (cart_name, meta_account_user_id, cart_is_default, cart_is_purchased)
      VALUES ('Default', ${userId}, TRUE, FALSE), ('Purchased', ${userId}, FALSE, TRUE)
      `,
    )
  },
  queryInviteExists: async (inviteCode) => {
    const [details] = await pgrm.queryRowsAsync<{ exists: boolean }>(
      //language=PostgreSQL
      sql`SELECT TRUE AS exists
FROM
  waiting_list
WHERE waiting_list_invite_code = ${inviteCode}`,
    )

    return details?.exists
  },
  deleteInviteCode: async (inviteCode) => {
    const res = await pgrm.queryAsync(
      //language=PostgreSQL
      sql`DELETE FROM waiting_list WHERE waiting_list_invite_code = ${inviteCode}`,
    )

    return res.rowCount
  },
}

export = accountAPI
