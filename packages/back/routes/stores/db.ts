import fomoplayerShared = require('fomoplayer_shared')
import sql from 'sql-template-strings'
const pg = fomoplayerShared.db.pg

export interface StoreRow {
  storeName: string
  id: number
  purchaseAvailable: boolean
  searchUrl: string | null
}

export const queryStores = (stores: string[] | null = null) =>
  pg.queryRowsAsync<StoreRow>(
    // language=PostgreSQL
    sql`-- queryStores
    SELECT store_name AS "storeName"
         , store_id AS "id"
         , store_purchase_available AS "purchaseAvailable"
         , store_search_url AS "searchUrl"
    FROM
      store
    WHERE ${stores} :: TEXT IS NULL OR LOWER(store_name) = ANY(${stores})
    `,
  )
