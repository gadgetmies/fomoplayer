// Local demo (demo-test workflow). Tracks are seeded so the tutorial doesn't auto-start for an
// empty collection; seedTracks picks the DB locally and the API on the preview, so this matches
// guided-tours-preview.ts line for line.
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
