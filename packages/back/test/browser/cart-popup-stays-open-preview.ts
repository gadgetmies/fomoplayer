// Preview demo (demo-preview workflow): runs against the deployed Railway PR preview with no direct DB access. The
// cart popup demo only needs some tracks to exist; seedTracks branches on PREVIEW_URL (POST /api/me/tracks here) so
// the seeding line is shared with the local test.
import { test } from 'cascade-test'
import { getSharedContext, getMobileContext, teardownSharedContext } from '../lib/setup'
import { seedTracks } from '../lib/seed'
import { resolveTestUserId } from '../lib/test-user'
import { cases } from '../lib/cart-popup-stays-open-steps'

test({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page } = await getSharedContext()
    const { page: phonePage } = await getMobileContext()
    const userId = await resolveTestUserId()
    await seedTracks({ userIds: [userId] })
    return { page, phonePage, timeout: 60000 }
  },
  ...cases,
})
