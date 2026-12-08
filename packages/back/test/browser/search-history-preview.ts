// Preview demo (demo-preview workflow): runs against the deployed Railway PR preview with no direct DB access.
// seedTracks posts the fixture tracks through the API there.
import { test } from 'cascade-test'
import { getSharedContext, teardownSharedContext } from '../lib/setup'
import { seedTracks } from '../lib/seed'
import { resolveTestUserId } from '../lib/test-user'
import { searchThreeTimes, backAndForwardShowEachSearch } from '../lib/search-history-steps'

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
