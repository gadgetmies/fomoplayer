// Preview demo (demo-preview workflow), run against the Railway PR preview. seedTracks seeds via
// the API there, so this matches icons-local.ts line for line.
import { test } from 'cascade-test'
import { getSharedContext, teardownSharedContext } from '../lib/setup'
import { seedTracks } from '../lib/seed'
import { resolveTestUserId } from '../lib/test-user'
import { tourIconViews } from '../lib/icons-steps'

test({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page } = await getSharedContext()
    await seedTracks({ userIds: [await resolveTestUserId()] })
    return { page, timeout: 120000 }
  },
  'icons render in the track list, support menu, settings and carts': tourIconViews,
})
