// Preview demo (demo-preview workflow): runs against the deployed Railway PR preview with no direct DB access.
// seedTracks posts the fixture tracks through the API there; the cart is filled through the UI.
const { test } = require('cascade-test')
const { getSharedContext, teardownSharedContext } = require('../lib/setup')
const { seedTracks } = require('../lib/seed')
const { resolveTestUserId } = require('../lib/test-user')
const { addFirstRecentTrackToDefaultCart } = require('../lib/cart-remove-keeps-row-steps')
const {
  ensureOtherCart,
  switchCartWhileItsTracksAreHeld,
  assertFilterUsableOnceLoaded,
} = require('../lib/cart-loading-in-table-steps')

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
