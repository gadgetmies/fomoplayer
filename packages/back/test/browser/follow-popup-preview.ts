// demo-preview entry: the follow popup's button reflects the follow state.
// Seeds the follow through the public API only (no DB access), so it runs
// unchanged against the remote Railway preview. Otherwise identical to
// follow-popup-local.ts.

import { test } from 'cascade-test'
import { getSharedContext, teardownSharedContext } from '../lib/setup'
import { resolveTestUserId } from '../lib/test-user'
import { seedTracks } from '../lib/seed'
import { seedFollowViaApi } from '../lib/follow-popup-seed'
import { openFollowPopupForFollowedTrack, assertFollowButtonReflectsState } from '../lib/follow-popup-steps'

test({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page } = await getSharedContext()
    const userId = await resolveTestUserId()
    await seedTracks({ userIds: [userId] })
    await seedFollowViaApi(page)
    await openFollowPopupForFollowedTrack(page)
    return { page, timeout: 30000 }
  },
  'follow popup lists active stores and flips the button on unfollow': assertFollowButtonReflectsState,
})
