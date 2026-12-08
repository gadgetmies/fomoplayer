// The interceptors are installed before the modules below load, as they always were: `import x = require()`
// runs in place, while `import { x } from` would be hoisted above the install.
import shared = require('fomoplayer_shared')
const spotifyInterceptor = shared.interceptors.spotify.init()
import * as R from 'ramda'
import dbModule = require('../../../lib/db')
const { initDb, pg } = dbModule
import track = require('../../../fixtures/noisia_concussion_spotify.json')
import assert = require('assert')
import tracksModule = require('../../../lib/tracks')
const { teardownTracks, addNewSpotifyTracksToDb } = tracksModule
import fixtureUtilsModule = require('../../../lib/fixture-utils')
const { updateDates } = fixtureUtilsModule
import { test } from 'cascade-test'
import expectedTrackDetails = require('../../../fixtures/spotify_track_details.json')
import testUserModule = require('../../../lib/test-user')
const { resolveTestUserId } = testUserModule

const trackWithUpdatedDates = updateDates()(track)
test({
  setup: async () => {
    await initDb()
    return { userId: await resolveTestUserId() }
  },
  'when a track is added': {
    setup: async ({ userId }) => addNewSpotifyTracksToDb([trackWithUpdatedDates], false, [userId]),
    'track is added to user': async () => {
      const [{ trackCount }] = await pg.queryRowsAsync('SELECT COUNT(*) :: INT AS "trackCount" FROM user__track')
      return assert.strictEqual(trackCount, 1)
    },
    'track details are mapped correctly': async () => {
      const [{ track_details: actualTrackDetails }] = await pg.queryRowsAsync('SELECT track_details FROM track_details')

      const actual = R.omit(['added', 'released', 'published', 'source_details'], actualTrackDetails)
      return assert.deepEqual(actual, expectedTrackDetails)
    },
    teardown: teardownTracks,
  },
  teardown: async () => {
    spotifyInterceptor.dispose()
  }
})
