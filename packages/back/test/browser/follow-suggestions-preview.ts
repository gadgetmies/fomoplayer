// demo-preview entry: purchased-cart follow suggestions on the Settings page.
// Seeds purchased tracks through the public API only (no DB access), so it runs
// unchanged against the remote Railway preview. Identical to
// follow-suggestions-local.ts apart from this comment — all behaviour lives in
// the shared steps/seed modules.

import { test } from 'cascade-test'
import { getSharedContext, teardownSharedContext } from '../lib/setup'
import { seedPurchasedViaApi } from '../lib/follow-suggestions-seed'
import { gotoFollowSuggestions, assertSuggestionsRenderAndIgnore } from '../lib/follow-suggestions-steps'

test({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page } = await getSharedContext()
    await seedPurchasedViaApi(page)
    await gotoFollowSuggestions(page)
    return { page, timeout: 30000 }
  },
  'purchased-cart follow suggestions render and can be ignored': assertSuggestionsRenderAndIgnore,
})
