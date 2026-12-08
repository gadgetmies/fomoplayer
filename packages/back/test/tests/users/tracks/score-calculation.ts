// The interceptors are installed before the modules below load, as they always were: `import x = require()`
// runs in place, while `import { x } from` would be hoisted above the install.
import shared = require('fomoplayer_shared')
const spotifyInterceptor = shared.interceptors.spotify.init()
import L = require('partial.lenses')
import dbModule = require('../../../lib/db')
const { initDb, pg } = dbModule
import logicModule = require('../../../../routes/users/logic')
const { getUserTracks } = logicModule
import assert = require('assert')
import { test } from 'cascade-test'
import beatportLibrary = require('../../../fixtures/my-beatport.json')
import firstTrack = require('../../../fixtures/noisia_concussion_beatport.json')
import secondTrack = require('../../../fixtures/noisia_purpose_beatport.json')
import scoreDetails = require('../../../fixtures/score-details.json')
import fixtureUtilsModule = require('../../../lib/fixture-utils')
const { updateDates } = fixtureUtilsModule
import tracksModule = require('../../../lib/tracks')
const { addNewBeatportTracksToDb, addPurchasedBeatportTracksToDb } = tracksModule
import scoresModule = require('../../../../jobs/scores')
const {
  updateDateReleasedScore,
  updateDatePublishedScore,
  updateDateAddedScore,
  updatePurchasedScores,
} = scoresModule
import testUserModule = require('../../../lib/test-user')
const { resolveTestUserId } = testUserModule

test({
  'when track and a remix is added': {
    setup: async () => {
      const updateDatesToToday = updateDates()
      await initDb()
      const userId = await resolveTestUserId()
      await addPurchasedBeatportTracksToDb(updateDatesToToday(beatportLibrary), [userId])
      await addNewBeatportTracksToDb(updateDatesToToday(firstTrack), false, [userId])
      await addNewBeatportTracksToDb(updateDatesToToday(secondTrack), false, [userId])
      await updateDateReleasedScore()
      await updateDatePublishedScore()
      await updateDateAddedScore()
      await updatePurchasedScores()
      return { userId }
    },
    'two tracks are added': async () => {
      const [{ trackCount }] = await pg.queryRowsAsync('select count(*) :: INT as "trackCount" from track')
      assert.strictEqual(trackCount, 3)
    },
    'correct score is returned': async ({ userId }) => {
      const tracks = await getUserTracks(userId)
      const actualScoreDetails = L.collect([L.query(L.props('score_details'), L.flat(L.values))], tracks.lists.new.tracks)
      assert.deepStrictEqual(actualScoreDetails, scoreDetails)
    },
    teardown: async () => {
      await initDb()
    },
  },
  teardown: async () => {
    spotifyInterceptor.dispose()
  }
})
