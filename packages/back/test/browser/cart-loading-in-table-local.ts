// Local demo (demo-test workflow): drives a backend running in the same environment. The tracks are seeded the
// same way as in the preview demo (seedTracks branches on PREVIEW_URL), so the two files differ only in this comment.
import { test } from 'cascade-test'
import { getSharedContext, teardownSharedContext } from '../lib/setup'
import { seedTracks } from '../lib/seed'
import { resolveTestUserId } from '../lib/test-user'
import { addFirstRecentTrackToDefaultCart } from '../lib/cart-remove-keeps-row-steps'
import {
  ensureOtherCart,
  switchCartWhileItsTracksAreHeld,
  assertFilterUsableOnceLoaded,
} from '../lib/cart-loading-in-table-steps'

test({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page } = await getSharedContext()
    const userId = await resolveTestUserId()
    await seedTracks({ userIds: [userId] })
    const trackTitle = await addFirstRecentTrackToDefaultCart(page)
    const { defaultCart, otherCart } = await ensureOtherCart(page)
    return { page, trackTitle, defaultCart, otherCart, timeout: 30000 }
  },

  'while a cart loads, the track list says so and the top bar stays with its filter disabled':
    switchCartWhileItsTracksAreHeld,
  'once the cart has loaded, the filter is usable': assertFilterUsableOnceLoaded,
})
