// The interceptors are installed before the modules below load, as they always were: `import x = require()`
// runs in place, while `import { x } from` would be hoisted above the install.
import shared = require('fomoplayer_shared')
const spotifyInterceptor = shared.interceptors.spotify.init()
import dbModule = require('../../../lib/db')
const { initDb, pg } = dbModule
import sql from 'sql-template-strings'
import assert = require('assert')
import { test } from 'cascade-test'
import beatportLibrary = require('../../../fixtures/my-beatport.json')
import fixtureUtilsModule = require('../../../lib/fixture-utils')
const { updateDates } = fixtureUtilsModule
import tracksModule = require('../../../lib/tracks')
const { addPurchasedBeatportTracksToDb } = tracksModule
import dbModule2 = require('../../../../routes/users/db')
const { addPurchasedTracksToUsers } = dbModule2
import testUserModule = require('../../../lib/test-user')
const { resolveTestUserId } = testUserModule

// Regression for the Beatport "My library" send. A track that resolves to
// multiple store URLs is returned once per URL by queryStoredTracksForUrls, so
// the purchased-tracks payload can legitimately contain the same track_id more
// than once. The cross join with the purchased cart then produced duplicate
// (cart_id, track_id) tuples in a single INSERT ... ON CONFLICT DO UPDATE, which
// Postgres rejects with: "ON CONFLICT DO UPDATE command cannot affect row a
// second time". addPurchasedTracksToUsers must dedupe and keep the earliest
// purchase timestamp.
const purchasedCartRows = (userId: number, trackId: number) =>
  pg.queryRowsAsync(
    sql`SELECT track__cart_added
        FROM track__cart NATURAL JOIN cart
        WHERE cart_is_purchased AND meta_account_user_id = ${userId} AND track_id = ${trackId}`,
  )

test({
  'sending purchased tracks containing a duplicate track_id': {
    setup: async () => {
      await initDb()
      const userId = await resolveTestUserId()
      await addPurchasedBeatportTracksToDb(updateDates()(beatportLibrary), [userId])
      const [{ track_id: trackId }] = await pg.queryRowsAsync(sql`SELECT track_id FROM track LIMIT 1`)
      const earlier = '2020-01-01T00:00:00.000Z'
      const later = '2020-02-01T00:00:00.000Z'
      // The same track_id twice (it resolved to two store URLs) — the bug trigger.
      await addPurchasedTracksToUsers(
        [userId],
        [
          { trackId, purchased: later },
          { trackId, purchased: earlier },
        ],
      )
      return { userId, trackId, earlier }
    },
    'inserts the track exactly once into the purchased cart': async ({ userId, trackId }) => {
      const rows = await purchasedCartRows(userId, trackId)
      assert.strictEqual(rows.length, 1)
    },
    'keeps the earliest purchase timestamp': async ({ userId, trackId, earlier }) => {
      const [{ track__cart_added }] = await purchasedCartRows(userId, trackId)
      assert.strictEqual(new Date(track__cart_added).toISOString(), earlier)
    },
    teardown: async () => {
      await initDb()
    },
  },
  teardown: async () => {
    spotifyInterceptor.dispose()
  },
})
