// Preview demo (demo-preview workflow) of enabling and disabling jobs on the admin Jobs page. Needs the session user
// to be an admin on the preview (the preview Actions bot is granted admin from its OIDC sub).
import { getSharedContext, teardownSharedContext } from '../lib/setup'
import { demoTest } from '../lib/demo-test'
import { gotoJobs, cases } from '../lib/admin-job-toggle-steps'

demoTest({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page } = await getSharedContext()
    await gotoJobs(page)
    return { page, timeout: 60000 }
  },
  cases,
})
