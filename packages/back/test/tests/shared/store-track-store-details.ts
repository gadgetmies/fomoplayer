import assert = require('assert')
import sql from 'sql-template-strings'
import { test, type TestContext } from 'cascade-test'
import shared = require('fomoplayer_shared')
const spotifyInterceptor = shared.interceptors.spotify.init()

import { initDb, pg } from '../../lib/db'
import { seedTracks } from '../../lib/seed'
import { teardownTracks } from '../../lib/tracks'
import { resolveTestUserId } from '../../lib/test-user'

test({
  setup: async () => {
    await initDb()
    const userId = await resolveTestUserId()
    return seedTracks({ userIds: [userId] })
  },
  teardown: async (ctx: TestContext = {}) => {
    await teardownTracks(ctx as Parameters<typeof teardownTracks>[0])
    spotifyInterceptor.dispose()
  },

  "the store's track details are stored in store__track_store_details, one row per store track": async ({
    addedTracks,
  }: TestContext = {}) => {
    const rows = await pg.queryRowsAsync(sql`
SELECT store__track_id
     , store__track_store_id
     , store__track_store_details ->> 'id' AS details_store_track_id
FROM store__track
  NATURAL LEFT JOIN store__track_store_details
WHERE track_id = ANY (${addedTracks})`)
    assert.ok(rows.length > 0, 'the seeded tracks must have store__track rows')
    for (const { store__track_id, store__track_store_id, details_store_track_id } of rows) {
      assert.strictEqual(
        String(details_store_track_id),
        String(store__track_store_id),
        `store__track ${store__track_id} must have its store details`,
      )
    }
  },
})
