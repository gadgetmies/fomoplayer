// Local demo (demo-test workflow): runs against a backend in the same runner.
// The mobile add-to-cart popup only needs some tracks to exist; seedTracks
// branches on PREVIEW_URL (direct DB here) so the seeding line is shared with
// the preview test.
import { test } from 'cascade-test'
import { getMobileContext, teardownSharedContext } from '../lib/setup'
import { seedTracks } from '../lib/seed'
import { resolveTestUserId } from '../lib/test-user'
import {
  gotoTracksAndOpenCartPopup,
  assertCartPopupAnchoredBottomAndOnTop,
} from '../lib/cart-popup-mobile-steps'

test({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page } = await getMobileContext()
    const userId = await resolveTestUserId()
    await seedTracks({ userIds: [userId] })
    await gotoTracksAndOpenCartPopup(page)
    return { page, timeout: 30000 }
  },

  'add-to-cart popup is anchored bottom-middle, on top, with a full-screen overlay':
    assertCartPopupAnchoredBottomAndOnTop,
})
