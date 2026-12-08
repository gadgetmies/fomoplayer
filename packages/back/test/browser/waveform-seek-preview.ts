// Preview demo (demo-preview workflow): runs against the deployed Railway PR preview with no direct DB access.
// Plays a Beatport track that has no stored waveform, so the waveform is generated from the 120 s sample that starts
// mid-track, and checks that the progress and click-to-seek map onto that sample rather than the full track. The
// track is seeded through POST /api/me/tracks, the same way as in the local test.
import { test } from 'cascade-test'
import { getSharedContext, teardownSharedContext } from '../lib/setup'
import { seedWaveformlessTrackViaApi } from '../lib/waveform-seek-seed'
import {
  playWaveformlessTrack,
  assertProgressStaysOnWaveform,
  assertClickingWaveformSeeks,
} from '../lib/waveform-seek-steps'

test({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page } = await getSharedContext()
    await seedWaveformlessTrackViaApi(page)
    await playWaveformlessTrack(page)
    return { page, timeout: 30000 }
  },

  'playback progress is drawn within the generated waveform': assertProgressStaysOnWaveform,
  'clicking the generated waveform seeks within the sample': assertClickingWaveformSeeks,
})
