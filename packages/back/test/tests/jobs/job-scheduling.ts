import assert = require('assert')
import { test } from 'cascade-test'
import sql from 'sql-template-strings'
import { initDb, pg } from '../../lib/db'
import { updateJobs, getScheduled, cancelAll } from '../../../job-scheduling'

// updateJobs runs every few minutes in production and re-reads the job table so
// that flipping job_enabled or editing job_schedule takes effect without a
// redeploy. These tests exercise that live reload path against a job the
// scheduler already holds in memory.
const JOB = 'updateTrackDetails'

const setEnabled = (enabled: boolean) => pg.queryAsync(sql`UPDATE job SET job_enabled = ${enabled} WHERE job_name = ${JOB}`)

const setSchedule = (schedule: string) =>
  pg.queryAsync(sql`UPDATE job_schedule SET job_schedule = ${schedule} WHERE job_id = (SELECT job_id FROM job WHERE job_name = ${JOB})`)

test({
  setup: async () => {
    await initDb()
    await setEnabled(true)
    await setSchedule('0 0 1 1 *')
    await updateJobs()
    assert.ok(getScheduled()[JOB], 'precondition: the job is scheduled after the first load')
  },
  teardown: () => cancelAll(),

  'disabling a scheduled job cancels it on the next reload': async () => {
    const task = getScheduled()[JOB].task
    await setEnabled(false)
    await updateJobs()
    assert.strictEqual(getScheduled()[JOB], undefined)
    assert.ok(task.isStopped(), 'the job no longer fires')
  },

  'a reload with the job still disabled does not throw': async () => {
    await updateJobs()
    assert.strictEqual(getScheduled()[JOB], undefined)
  },

  're-enabling the job schedules it again': async () => {
    await setEnabled(true)
    await updateJobs()
    assert.ok(getScheduled()[JOB])
    assert.ok(getScheduled()[JOB].task.isRunning())
  },

  'changing the schedule replaces the running job': async () => {
    const before = getScheduled()[JOB].task
    await setSchedule('0 1 1 1 *')
    await updateJobs()
    const after = getScheduled()[JOB]
    assert.strictEqual(after.schedule, '0 1 1 1 *')
    assert.notStrictEqual(after.task, before)
    assert.ok(before.isStopped(), 'the replaced job no longer fires')
    assert.ok(after.task.isRunning())
  },

  'a schedule that can never fire is skipped instead of breaking the reload': async () => {
    await setSchedule('0 0 31 2 *') // 31 February
    await updateJobs()
    assert.strictEqual(getScheduled()[JOB], undefined)
    await setSchedule('0 1 1 1 *')
    await updateJobs()
    assert.ok(getScheduled()[JOB], 'a later valid schedule is picked up again')
  },

  'a schedule that cannot be parsed is skipped instead of breaking the reload': async () => {
    await setSchedule('not a schedule')
    await updateJobs()
    assert.strictEqual(getScheduled()[JOB], undefined)
  },
})
