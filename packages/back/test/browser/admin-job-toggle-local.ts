// Local demo (demo-test workflow) of enabling and disabling jobs on the admin Jobs page.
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
