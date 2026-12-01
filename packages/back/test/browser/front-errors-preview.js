// Preview demo (demo-preview workflow): runs against the deployed PR preview. Shows that typing in a
// cart popup's search filters the carts, that a track list failure while a track plays is drawn again with a notice
// below the top bar and the track keeps playing, and that a part that keeps failing offers Try again and Reload page.
// The local and preview tests are identical apart from this comment.
const { test } = require('cascade-test')
const { getSharedContext, teardownSharedContext } = require('../lib/setup')
const { seedFrontErrorsViaApi } = require('../lib/front-errors-seed')
const steps = require('../lib/front-errors-steps')

test({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page } = await getSharedContext()
    await seedFrontErrorsViaApi(page)
    await steps.openTracks(page)
    return { page, timeout: 60000 }
  },

  'the cart popup search on a track row filters the carts': steps.cartPopupSearchFiltersOnATrackRow,
  'a track plays': steps.playFirstTrack,
  'the cart popup search in the player filters the carts': steps.cartPopupSearchFiltersInThePlayer,
  'a track list failure is restored with a notice and the track keeps playing':
    steps.trackListFailureKeepsThePlayingTrack,
  'a part that keeps failing offers Try again and Reload page': steps.repeatedFailureOffersTryAgainAndReload,
  'an error outside rendering only shows the notice': steps.errorOutsideRenderingOnlyShowsTheNotice,
})
