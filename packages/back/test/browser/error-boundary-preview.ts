// Preview demo (demo-preview workflow), run against the Railway PR preview. No seeded state is
// needed, so this is identical to error-boundary-local.ts.
import { test } from 'cascade-test'
import { getSharedContext, teardownSharedContext } from '../lib/setup'
import { crashAndAssertFallback, assertAppRecoversWithoutCrashParam } from '../lib/error-boundary-steps'

test({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page } = await getSharedContext()
    return { page, timeout: 30000 }
  },
  'a render error shows the fallback and is reported to the backend': crashAndAssertFallback,
  'the app renders normally without the crash parameter': assertAppRecoversWithoutCrashParam,
})
