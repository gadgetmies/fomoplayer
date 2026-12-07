// Preview demo (demo-preview workflow): runs against the deployed Railway PR preview with no direct DB access.
// seedTracks posts the fixture tracks through the API there.
const { test } = require('cascade-test')
const { getSharedContext, teardownSharedContext } = require('../lib/setup')
const { seedTracks } = require('../lib/seed')
const { resolveTestUserId } = require('../lib/test-user')
const { searchThreeTimes, backAndForwardShowEachSearch } = require('../lib/search-history-steps')

test({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page } = await getSharedContext()
    const userId = await resolveTestUserId()
    await seedTracks({ userIds: [userId] })
    const history = await searchThreeTimes({ page })
    return { page, history, timeout: 60000 }
  },

  'Back and Forward show the terms and results of each search at once': backAndForwardShowEachSearch,
})
