// Preview demo (demo-preview workflow): runs against the deployed Railway PR preview with no direct DB access. The
// popup swipe demo only needs some tracks to exist; seedTracks branches on PREVIEW_URL (POST /api/me/tracks here) so
// the seeding line is shared with the local test.
import { test } from 'cascade-test'
import { getMobileContext, teardownSharedContext } from '../lib/setup'
import { seedTracks } from '../lib/seed'
import { resolveTestUserId } from '../lib/test-user'
import { gotoTracksAndOpenCartPopup, cases } from '../lib/popup-swipe-mobile-steps'

test({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page } = await getMobileContext()
    const userId = await resolveTestUserId()
    await seedTracks({ userIds: [userId] })
    await gotoTracksAndOpenCartPopup(page)
    return { page, timeout: 30000 }
  },
  ...cases,
})
