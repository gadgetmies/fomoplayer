// demo-test entry: the followed artist/label/playlist lists on the Settings
// "Following" tab are not scroll containers. Seeds the follow through the DB
// because following via the API calls the authenticated Beatport API, which
// the CI runner cannot reach. Otherwise identical to followed-lists-preview.ts.

import { test } from 'cascade-test'
import { getSharedContext, teardownSharedContext } from '../lib/setup'
import { resolveTestUserId } from '../lib/test-user'
import { seedTracks } from '../lib/seed'
import { seedFollowViaDb } from '../lib/follow-popup-seed'
import { gotoFollowedArtists, assertFollowedListIsNotScrollContainer } from '../lib/followed-lists-steps'

test({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page } = await getSharedContext()
    const userId = await resolveTestUserId()
    await seedTracks({ userIds: [userId] })
    await seedFollowViaDb(userId)
    await gotoFollowedArtists(page)
    return { page, timeout: 30000 }
  },
  'followed artists list grows with its contents instead of scrolling': assertFollowedListIsNotScrollContainer,
})
