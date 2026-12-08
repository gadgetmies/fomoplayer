// Local demo (demo-test workflow): seeds the database directly, since the test
// drives a backend running in the same environment.
import { test } from 'cascade-test'
import { getSharedContext, teardownSharedContext } from '../lib/setup'
import { seedTracks } from '../lib/seed'
import { resolveTestUserId } from '../lib/test-user'
import { seedRadiatorPresetsViaDb, runRadiatorJobsViaDb, seedLargeRadiatorRunsViaDb } from '../lib/radiator-mock'
import { gotoRadiator, assertRadiatorShowsSeededData } from '../lib/admin-radiator-steps'

test({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page } = await getSharedContext()
    const userId = await resolveTestUserId()
    await seedTracks({ userIds: [userId] })
    await seedRadiatorPresetsViaDb()
    await runRadiatorJobsViaDb()
    await seedLargeRadiatorRunsViaDb()
    await gotoRadiator(page)
    return { page, timeout: 30000 }
  },

  'seeded radiator preset renders chart data in the local environment': assertRadiatorShowsSeededData,
})
