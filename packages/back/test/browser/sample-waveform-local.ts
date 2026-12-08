// Local demo (demo-test workflow): runs against a backend in the same runner.
// The same steps as sample-waveform-preview.ts. The runner has no object storage to upload to, so the sample is
// stored through the DB, with its waveform rendered by the same code the upload uses.
import { test } from 'cascade-test'
import { getSharedContext, teardownSharedContext } from '../lib/setup'
import { resolveTestUserId } from '../lib/test-user'
import { insertSampleViaDb } from '../lib/sample-waveform-seed'
import {
  playUploadedSample,
  assertStoredWaveformShown,
  assertClickingWaveformSeeks,
} from '../lib/sample-waveform-steps'

test({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page } = await getSharedContext()
    await insertSampleViaDb(await resolveTestUserId())
    await playUploadedSample(page)
    return { page, timeout: 30000 }
  },

  'the player shows the waveform rendered at upload': assertStoredWaveformShown,
  'clicking the waveform seeks in the sample': assertClickingWaveformSeeks,
})
