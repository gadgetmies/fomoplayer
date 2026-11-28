// Preview demo (demo-preview workflow): how a cart under review looks on a phone. Seeds the demo cart through the API with the
// desktop session (the same seeding as cart-review-mobile-preview.js), then in the touch-enabled Pixel 5 context checks the
// Review switch, the Filter box, buttons and review tabs at one height with the tabs on the Filter box's background,
// accepts and rejects a track in the All tab, checks both are dimmed, and opens each one's cart popup, which must cover
// the whole screen at full strength; last, that the Settings tabs keep their own height. The local and preview tests
// are identical apart from this comment.
const { test } = require('cascade-test')
const { getSharedContext, getMobileContext, teardownSharedContext } = require('../lib/setup')
const { seedCartReviewViaApi } = require('../lib/cart-review-seed')
const steps = require('../lib/cart-review-looks-steps')

test({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page: desktopPage } = await getSharedContext()
    const { cart } = await seedCartReviewViaApi(desktopPage)
    const { page } = await getMobileContext()
    await steps.openCart(page, cart)
    return { page, timeout: 60000 }
  },

  'the Review switch shows its track on the cart bar while off': steps.reviewSwitchVisibleWhileOff,
  'the Filter box and Find similar stand equally tall': steps.filterAndFindSimilarShareOneHeight,
  'turning review on opens the All tab': steps.turnOnReview,
  'the review tabs stand as tall as the Filter box and the buttons, on its background':
    steps.reviewControlsShareOneHeightAndBackground,
  'accepting and rejecting tracks from their rows': steps.acceptAndRejectInAllTab,
  'the All tab dims accepted and rejected tracks and strikes only the rejected through':
    steps.decidedTracksDimmedInAllTab,
  'the cart popup of a rejected track covers the whole screen': steps.cartPopupOfRejectedRowCoversTheScreen,
  'the cart popup of an accepted track covers the whole screen': steps.cartPopupOfAcceptedRowCoversTheScreen,
  'the Settings tabs keep their own height': steps.settingsTabsKeepTheirHeight,
})
