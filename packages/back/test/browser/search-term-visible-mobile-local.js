// Local demo (demo-test workflow): drives a backend running in the same environment. The tracks are seeded the
// same way as in the preview demo (seedTracks branches on PREVIEW_URL), so the two files differ only in this comment.
const { test } = require('cascade-test')
const { getMobileContext, teardownSharedContext } = require('../lib/setup')
const { seedTracks } = require('../lib/seed')
const { resolveTestUserId } = require('../lib/test-user')
const {
  searchOnPhone,
  termIsVisibleAfterReload,
  inputIsVisibleWhenTapped,
} = require('../lib/search-term-visible-mobile-steps')

test({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page } = await getMobileContext()
    const userId = await resolveTestUserId()
    await seedTracks({ userIds: [userId] })
    await searchOnPhone({ page })
    return { page, timeout: 60000 }
  },

  'after a reload on a phone the search term is inside the search bar': termIsVisibleAfterReload,
  'tapping the search bar then brings its input into view': inputIsVisibleWhenTapped,
})
