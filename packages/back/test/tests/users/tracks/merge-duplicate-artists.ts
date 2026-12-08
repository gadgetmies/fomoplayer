// The interceptors are installed before the modules below load, as they always were: `import x = require()`
// runs in place, while `import { x } from` would be hoisted above the install.
import shared = require('fomoplayer_shared')
const spotifyInterceptor = shared.interceptors.spotify.init()
import dbModule = require('../../../lib/db')
const { initDb, pg } = dbModule
import firstTrack = require('../../../fixtures/noisia_concussion_beatport.json')
import secondTrack = require('../../../fixtures/noisia_purpose_beatport.json')
import assert = require('assert')
import tracksModule = require('../../../lib/tracks')
const { setupBeatportTracks, teardownTracks } = tracksModule
import testUserModule = require('../../../lib/test-user')
const { resolveTestUserId } = testUserModule
import { test } from 'cascade-test'

test({
  setup: async () => {
    await initDb()
    return { userId: await resolveTestUserId() }
  },
  'when duplicate artists are added': {
    setup: async ({ userId }) => setupBeatportTracks([{ tracks: firstTrack }, { tracks: secondTrack }], false, [userId]),
    'only one artist is added to db': async () => {
      const [{ artistCount }] = await pg.queryRowsAsync('select count(*) :: INT as "artistCount" from artist')
      assert.strictEqual(artistCount, 1)
    },
    teardown: teardownTracks,
  },
  teardown: async () => {
    spotifyInterceptor.dispose()
  }
})
