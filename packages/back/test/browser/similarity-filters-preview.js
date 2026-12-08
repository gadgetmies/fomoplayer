// Preview demo (demo-preview workflow): seeds through the API with the browser session (the cart similarity
// demo's tracks and cart, plus a heard track and two tracks by a bought-from artist), then walks through Unheard only
// and New artists only on a cart's and a track's "Find similar". The local and preview tests are identical apart from
// this comment.
const { test } = require('cascade-test')
const { getSharedContext, teardownSharedContext } = require('../lib/setup')
const { seedSimilarityFiltersViaApi } = require('../lib/similarity-filters-seed')
const steps = require('../lib/similarity-filters-steps')
const { SEARCH_TIMEOUT } = require('../lib/cart-similarity-steps')

test({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page } = await getSharedContext()
    const seeded = await seedSimilarityFiltersViaApi(page)
    return { page, ...seeded, timeout: 4 * SEARCH_TIMEOUT + 60000 }
  },

  'cart Find similar: Unheard only and New artists only': async ({ page, cart }) => {
    await steps.openCartSearch(page, cart)
    await steps.cartFilters({ page })
  },
  'track Find similar: Unheard only and New artists only': async ({ page, seedTrack }) => {
    await steps.openTrackSearch(page, seedTrack)
    await steps.trackFilters({ page })
  },
})
