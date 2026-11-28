// Preview demo (demo-preview workflow): seeds three carts through the API with the browser session, then reviews
// the first one: the cart menu of a row shows a change to the other cart, Next on the Accepted tab plays the next
// accepted track, and Next on To review steps over a track removed from the cart. It then reviews a third cart, longer
// than three pages with its first two pages decided: Next on All loads pages until one has a track to review, and Next
// on the last loaded row of To review loads the next page. The local and preview tests are identical apart from this
// comment.
const { test } = require('cascade-test')
const { getSharedContext, teardownSharedContext } = require('../lib/setup')
const { seedCartReviewPlaybackViaApi, seedCartReviewPagingViaApi } = require('../lib/cart-review-playback-seed')
const steps = require('../lib/cart-review-playback-steps')

test({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page } = await getSharedContext()
    const { cart } = await seedCartReviewPlaybackViaApi(page)
    const { cart: pagingCart } = await seedCartReviewPagingViaApi(page)
    await steps.openCartAndTurnOnReview(page, cart)
    return { page, pagingCart, timeout: 60000 }
  },

  'the cart menu of a row shows the track taken out of another cart and put back': steps.otherCartInRowMenu,
  'Next on the Accepted tab plays the next accepted track': steps.nextPlaysTheAcceptedTab,
  'Next on To review steps over a track removed from the cart': steps.nextSkipsATrackRemovedFromTheCart,
  'Next on All loads pages until one has a track to review': steps.nextOnAllLoadsPagesUntilATrackToReview,
  'Next on To review loads the next page after the last loaded track': steps.nextOnToReviewLoadsTheNextPage,
})
