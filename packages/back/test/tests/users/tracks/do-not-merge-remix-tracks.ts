// The interceptors are installed before the modules below load, as they always were: `import x = require()`
// runs in place, while `import { x } from` would be hoisted above the install.
import shared = require('fomoplayer_shared')
const spotifyInterceptor = shared.interceptors.spotify.init()
import dbModule = require('../../../lib/db')
const { initDb, pg } = dbModule
import firstTrack = require('../../../fixtures/noisia_purpose_beatport.json')
import secondTrack = require('../../../fixtures/noisia_purpose_remix_beatport.json')
import assert = require('assert')
import { test } from 'cascade-test'
import tracksModule = require('../../../lib/tracks')
const { setupBeatportTracks, teardownTracks } = tracksModule
import testUserModule = require('../../../lib/test-user')
const { resolveTestUserId } = testUserModule

test({
  setup: async () => {
    await initDb()
    return { userId: await resolveTestUserId() }
  },
  'when track and a remix is added': {
    setup: async ({ userId }) => setupBeatportTracks([{ tracks: firstTrack }, { tracks: secondTrack }], false, [userId]),
    'two tracks are added': async () => {
      const [{ trackCount }] = await pg.queryRowsAsync('select count(*) as "trackCount" from track')
      assert.equal(trackCount, 2)
    },
    teardown: teardownTracks,
  },
  teardown: async () => {
    spotifyInterceptor.dispose()
  }
})
