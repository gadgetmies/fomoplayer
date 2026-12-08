// Local demo (demo-test workflow): recorded against a backend spun up inside
// the CI runner. Seeds the unsubscribe URL through the logged-in browser
// session (same code path as the preview test) — no direct DB access needed.
import { test } from 'cascade-test'
import { getSharedContext, teardownSharedContext } from '../lib/setup'
import { seedUnsubscribeTokenViaApi } from '../lib/email-unsubscribe-seed'
import { gotoUnsubscribePage, assertUnsubscribeAndResubscribe } from '../lib/email-unsubscribe-steps'

test({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page } = await getSharedContext()
    const token = await seedUnsubscribeTokenViaApi(page)
    await gotoUnsubscribePage(page, token)
    return { page, timeout: 30000 }
  },

  'no-login unsubscribe page opts out and back in': assertUnsubscribeAndResubscribe,
})
