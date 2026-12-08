// Preview demo (demo-preview workflow), run against the Railway PR preview. Tracks are seeded
// (via the API there) so the tutorial doesn't auto-start for an empty collection; this matches
// guided-tours-local.ts line for line.
import { test } from 'cascade-test'
import { getSharedContext, teardownSharedContext } from '../lib/setup'
import { seedTracks } from '../lib/seed'
import { resolveTestUserId } from '../lib/test-user'
import { walkOnboarding, walkSettingsHelp } from '../lib/guided-tours-steps'

test({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page } = await getSharedContext()
    await seedTracks({ userIds: [await resolveTestUserId()] })
    return { page, timeout: 60000 }
  },
  'the onboarding tutorial opens, advances and closes': walkOnboarding,
  'the Settings help tour steps forward and back': walkSettingsHelp,
})
