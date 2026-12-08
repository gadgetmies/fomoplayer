// demo-preview entry: single-row artist/label carousels on the Settings
// "Following" tab (follow search results and purchase-based suggestions), with
// vertical swipes over them scrolling the page, and their mouse controls
// (arrow buttons, edge fade, Shift + wheel). Seeds purchased tracks through
// the public API, which works locally and on the preview, so this file matches
// follow-carousel-local.ts apart from this comment.

import { test } from 'cascade-test'
import { getSharedContext, getMobileContext, teardownSharedContext } from '../lib/setup'
import { seedPurchasedViaApi } from '../lib/follow-suggestions-seed'
import {
  gotoFollowing,
  assertSuggestionsCarousel,
  assertSearchResultsCarousel,
  assertMouseControls,
} from '../lib/follow-carousel-steps'

test({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page: desktopPage } = await getSharedContext()
    await seedPurchasedViaApi(desktopPage)
    const { page } = await getMobileContext()
    await gotoFollowing(page)
    return { page, desktopPage, timeout: 60000 }
  },
  'follow suggestions are a single-row carousel that lets vertical swipes scroll the page': assertSuggestionsCarousel,
  'follow search results are a single-row carousel that lets vertical swipes scroll the page':
    assertSearchResultsCarousel,
  'with a mouse, arrow buttons and Shift + wheel scroll the carousel while the wheel scrolls the page':
    assertMouseControls,
})
