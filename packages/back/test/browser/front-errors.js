// The front-end error handling in the default browser run (the demo pair front-errors-local.js / -preview.js does not
// run there): the cart popup search, a failing part restored with a notice while the track keeps playing, and a part
// that keeps failing offering Try again and Reload page. Same steps and seeding as the demo pair.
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
