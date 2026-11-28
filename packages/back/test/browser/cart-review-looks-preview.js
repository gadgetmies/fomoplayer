// Preview demo (demo-preview workflow): how a cart under review looks on a desktop. Seeds the demo cart through the API with
// the browser session (the same seeding as cart-review-preview.js), then shows the Review switch standing out from the
// cart bar while off, the bar's Filter box, buttons and review tabs at one height with the tabs on the Filter box's
// background, and accepted and rejected tracks dimmed in the All tab (only rejected ones struck through), at full
// strength while playing and in the Accepted tab, and their cart popups opening on top at full strength; last, that the
// Settings tabs keep their own height. The local and preview tests are identical apart from this comment.
const { test } = require('cascade-test')
const { getSharedContext, teardownSharedContext } = require('../lib/setup')
const { seedCartReviewViaApi } = require('../lib/cart-review-seed')
const steps = require('../lib/cart-review-looks-steps')

test({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page } = await getSharedContext()
    const { cart } = await seedCartReviewViaApi(page)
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
  'the Accepted tab shows the accepted tracks at full strength': steps.acceptedTabIsNotDimmed,
  'the cart popup of a rejected track opens on top at full strength': steps.hoverCartPopupOfRejectedRow,
  'the cart popup of an accepted track opens on top at full strength': steps.hoverCartPopupOfAcceptedRow,
  'a playing accepted track is at full strength': steps.playingAcceptedTrackIsBright,
  'the Settings tabs keep their own height': steps.settingsTabsKeepTheirHeight,
})
