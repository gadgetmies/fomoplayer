// Local demo (demo-test workflow). Seeding goes through seedTracks, which already picks the DB
// locally and the API on the preview, so this matches icons-preview.ts line for line.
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
