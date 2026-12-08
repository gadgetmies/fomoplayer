// Preview demo (demo-preview workflow): recorded against the deployed Railway
// PR preview, which has no direct DB access. The flow needs no seeded state
// beyond the logged-in session, so it is identical to the local test; only
// this comment and the filename differ.
import { test } from 'cascade-test'
import { getSharedContext, teardownSharedContext } from '../lib/setup'
import {
  startCallbackListener,
  buildCliLoginLink,
  assertLinkCannotBeReused,
} from '../lib/cli-login-link-reuse-steps'

let callbackListener: Awaited<ReturnType<typeof startCallbackListener>> | null = null

test({
  teardown: async () => {
    if (callbackListener) await callbackListener.close()
    await teardownSharedContext()
  },
  setup: async () => {
    const { page } = await getSharedContext()
    callbackListener = await startCallbackListener()
    const link = buildCliLoginLink(page, callbackListener.port)
    return { page, link, timeout: 30000 }
  },

  'an approved CLI login link shows "already used" when reopened': assertLinkCannotBeReused,
})
