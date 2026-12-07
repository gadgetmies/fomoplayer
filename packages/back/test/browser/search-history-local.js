// Local demo (demo-test workflow): drives a backend running in the same environment. The tracks are seeded the
// same way as in the preview demo (seedTracks branches on PREVIEW_URL), so the two files differ only in this comment.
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
