import { setupBeatportTracks } from './tracks'
import { getBrowserContext } from './setup'
import { beatportTracksTransform } from '../../../browser-extension/src/js/transforms/beatport'
import { storeUrl as beatportUrl } from '../../routes/stores/beatport/logic'

import firstTrack = require('../fixtures/noisia_concussion_beatport.json')
import secondTrack = require('../fixtures/noisia_purpose_beatport.json')
import thirdTrack = require('../fixtures/noisia_purpose_remix_beatport.json')
import fourthTrack = require('../fixtures/beatport_operator_track_pageprops.json')
import fifthTrack = require('../fixtures/beatport_dub_power_track_pageprops.json')
import sixthTrack = require('../fixtures/noisia_block_control_beatport.json')

const seedFixtures = [firstTrack, secondTrack, thirdTrack, fourthTrack, fifthTrack, sixthTrack]
const transformedSeedTracks = seedFixtures.flatMap((fixture) => beatportTracksTransform(fixture))
const seededTrackIds = Array.from(new Set(transformedSeedTracks.map(({ id }) => id).filter(Boolean)))
const seededTrackTitles = transformedSeedTracks.map(({ title }) => title).filter(Boolean)
const seededTrackArtists = Array.from(
  new Set(
    transformedSeedTracks.flatMap(({ artists = [] }) =>
      artists
        .filter(({ role }: { role: string }) => role === 'author')
        .map(({ name }: { name: string }) => name)
        .filter(Boolean),
    ),
  ),
)

const isRemotePreview = Boolean(process.env.PREVIEW_URL)

export const seedTracks = async ({ userIds }: { userIds: number[] }) => {
  if (isRemotePreview) {
    // In remote preview mode the bot user is the only test user; we seed via
    // the existing POST /api/me/tracks endpoint (same path as the Chrome ext).
    // skipOld=false matches the local path below: the fixtures are all older
    // than TRACK_MAX_AGE_DAYS, so without it the endpoint answers 201 but
    // stores none of them and the preview's track list stays empty.
    const ctx = getBrowserContext()!
    const tracks = seedFixtures.flatMap((fixture) => beatportTracksTransform(fixture))
    const res = await ctx.request.post(`${process.env.PREVIEW_URL}/api/me/tracks?skipOld=false`, {
      data: tracks,
      headers: { 'x-multi-store-player-store': beatportUrl },
    })
    if (!res.ok()) throw new Error(`Seeding tracks failed: HTTP ${res.status()} — ${await res.text()}`)
    return { addedTracks: [], addedSources: [] }
  }

  return setupBeatportTracks(seedFixtures.map((tracks) => ({ tracks })), false, userIds)
}

export const seededTrackAssertions = {
  ids: seededTrackIds,
  titles: seededTrackTitles,
  artists: seededTrackArtists,
}
