import assert = require('assert')
import sql from 'sql-template-strings'
import { test } from 'cascade-test'
// The interceptors are installed before the modules below load, as they always were: `import x = require()`
// runs in place, while `import { x } from` would be hoisted above the install.
import shared = require('fomoplayer_shared')
const spotifyInterceptor = shared.interceptors.spotify.init()
import dbModule = require('../../../lib/db')
const { initDb, pg } = dbModule
import seedModule = require('../../../lib/seed')
const { seedTracks, seededTrackAssertions } = seedModule
import tracksModule = require('../../../lib/tracks')
const { teardownTracks } = tracksModule
import testUserModule = require('../../../lib/test-user')
const { resolveTestUserId } = testUserModule

test({
  setup: async () => {
    await initDb()
    const userId = await resolveTestUserId()
    const seeded = await seedTracks({ userIds: [userId] })
    return { userId, ...seeded }
  },
  teardown: async (ctx) => {
    await teardownTracks(ctx)
    spotifyInterceptor.dispose()
  },

  'seed tracks are inserted and linked to user': async ({ userId }) => {
    const expectedIds = seededTrackAssertions.ids
    assert.ok(expectedIds.length > 0, 'seed fixture assertions should contain track ids')

    const userTracks = await pg.queryRowsAsync(
      sql`SELECT st.store__track_store_id::text AS "id", t.track_title AS title
          FROM user__track ut
          JOIN track t ON ut.track_id = t.track_id
          JOIN store__track st ON t.track_id = st.track_id
          WHERE ut.meta_account_user_id = ${userId}
            AND st.store__track_store_id::text = ANY(${expectedIds})
          ORDER BY st.store__track_store_id::text`,
    )
    const foundIds = userTracks.map(({ id }: { id: string }) => id).sort()
    const missingIds = expectedIds.filter((id) => !foundIds.includes(id)).sort()
    assert.deepStrictEqual(missingIds, [], `missing seeded track ids in user__track: ${missingIds.join(', ')}`)

    const foundTitles = userTracks.map(({ title }: { title: string }) => title).sort()
    const expectedTitles = [...seededTrackAssertions.titles].sort()
    assert.deepStrictEqual(foundTitles, expectedTitles, 'seeded track titles should match the fixture transform')
  },
})
