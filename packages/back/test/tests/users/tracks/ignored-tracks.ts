// The interceptors are installed before the modules below load, as they always were: `import x = require()`
// runs in place, while `import { x } from` would be hoisted above the install.
import shared = require('fomoplayer_shared')
const spotifyInterceptor = shared.interceptors.spotify.init()
import dbModule = require('../../../lib/db')
const { initDb, pg } = dbModule
import firstTrack = require('../../../fixtures/noisia_concussion_beatport.json')
import assert = require('assert')
import tracksModule = require('../../../lib/tracks')
const { setupBeatportTracks, teardownTracks } = tracksModule
import fixtureUtilsModule = require('../../../lib/fixture-utils')
const { updateDates } = fixtureUtilsModule
import { test } from 'cascade-test'
import testUserModule = require('../../../lib/test-user')
const { resolveTestUserId } = testUserModule

import logicModule = require('../../../../routes/users/logic')
const { addArtistsOnLabelsToIgnore, removeArtistsOnLabelsIgnores } = logicModule

const tracksWithUpdatedDates = updateDates()(firstTrack)
test({
  setup: async () => {
    await initDb()
    return { userId: await resolveTestUserId() }
  },
  'when a track is added': {
    setup: async ({ userId }) => ({ userId, ...(await setupBeatportTracks([{ tracks: tracksWithUpdatedDates }], false, [userId])) }),
    'track is added to user': async () => {
      const [{ trackCount }] = await pg.queryRowsAsync('select count(*) :: INT as "trackCount" from user__track')
      return assert.strictEqual(trackCount, 1)
    },
    'when artists on labels are added to ignore': {
      setup: async ({ userId }) => ({ userId, ignoreIds: await addArtistsOnLabelsToIgnore(userId, { artistIds: [1], labelIds: [1] }) }),
      teardown: async ({ ignoreIds }) => removeArtistsOnLabelsIgnores(ignoreIds),
      'tracks are added for the user with ignore': async () => {
        const res = await pg.queryRowsAsync('select user__track_ignored from user__track')
        assert.strictEqual(res.length, 1)
        assert.notEqual(res[0].user__track_ignored, null)
      },
      'when the track is re-added': {
        setup: async ({ userId }) => ({ userId, ...(await setupBeatportTracks([{ tracks: tracksWithUpdatedDates }], false, [userId])) }),
        teardown: teardownTracks,
        'tracks are added for the user with ignore': async () => {
          const res = await pg.queryRowsAsync('select user__track_ignored from user__track')
          assert.strictEqual(res.length, 1)
          assert.notEqual(res[0].user__track_ignored, null)
        },
      },
      // TODO: when another track from the same artist on the same label is added
    },
    teardown: teardownTracks,
  },
  teardown: async () => {
    spotifyInterceptor.dispose()
  }
})
