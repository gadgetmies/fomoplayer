import sql from 'sql-template-strings'
import type { IngestedTrack } from '../../routes/shared/tracks'
import { removeSources } from './sources'
import { pg } from './db'
import { insertSource } from '../../jobs/watches/shared/db'
import { storeUrl as beatportUrl } from '../../routes/stores/beatport/logic'
import { storeUrl as spotifyUrl } from '../../routes/stores/spotify/logic'
import { storeUrl as bandcampUrl } from '../../routes/stores/bandcamp/logic'
import { addStoreTracksToUsers } from '../../routes/shared/tracks'
import { queryArtistsForTracks, removeArtists } from './artists'
import { queryReleasesForTracks, removeReleases } from './releases'
import { queryLabelsForTracks, removeLabels } from './labels'
import {
  beatportTracksTransform,
  beatportLibraryTransform,
} from '../../../browser-extension/src/js/transforms/beatport'
import { spotifyTracksTransform } from 'fomoplayer_browser_extension/src/js/transforms/spotify'

const addBeatportTracks = async (tracks: IngestedTrack[], skipOld: boolean, type = 'new', userIds: number[]) => {
  const sourceId = await insertSource({
    operation: 'tracksHandlerTest',
    type: 'new',
    storeUrl: beatportUrl,
  })
  const addedTracks = await addStoreTracksToUsers(beatportUrl, tracks, userIds, sourceId, skipOld, type)

  return {
    sourceId,
    addedTracks,
  }
}

const addSpotifyTracks = async (tracks: IngestedTrack[], skipOld: boolean, type = 'new', userIds: number[]) => {
  const sourceId = await insertSource({
    operation: 'tracksHandlerTest',
    type: 'new',
    storeUrl: spotifyUrl,
  })
  const addedTracks = await addStoreTracksToUsers(spotifyUrl, tracks, userIds, sourceId, skipOld, type)

  return {
    sourceId,
    addedTracks,
  }
}

// JavaScript callers got the Spotify variant as `addTracks` (the later assignment replaced the Beatport one).
export const addTracks = addSpotifyTracks

export const addNewBeatportTracksToDb = async (tracks: unknown, skipOld: boolean, userIds: number[]) =>
  await addBeatportTracks(beatportTracksTransform(tracks), skipOld, 'new', userIds)

export const addPurchasedBeatportTracksToDb = async (tracks: unknown, userIds: number[]) =>
  await addBeatportTracks(beatportLibraryTransform(tracks), false, 'purchased', userIds)

export const removeTracks = async (trackIds: number[]) =>
  await pg.queryRowsAsync(
    // language=PostgreSQL
    sql`
DELETE from track WHERE track_id = ANY(${trackIds})
`,
  )

export const addBandcampTracks = async (
  tracks: unknown, // callers pass JSON fixtures, which are not literally IngestedTrack[]
  userIds: number[],
  { skipOld = false, type = 'new' }: { skipOld?: boolean; type?: string } = {},
) => {
  const sourceId = await insertSource({
    operation: 'tracksHandlerTest',
    type,
    storeUrl: bandcampUrl,
  })
  const addedTracks = await addStoreTracksToUsers(bandcampUrl, tracks as IngestedTrack[], userIds, sourceId, skipOld, type)
  return { sourceId, addedTracks }
}

export const addNewSpotifyTracksToDb = async (tracks: unknown, skipOld = false, userIds: number[]) => {
  const sourceId = await insertSource({
    operation: 'tracksHandlerTest',
    type: 'new',
    storeUrl: spotifyUrl,
  })
  const addedTracks = await addStoreTracksToUsers(
    spotifyUrl,
    spotifyTracksTransform(tracks),
    userIds,
    sourceId,
    skipOld,
  )

  return {
    sourceId,
    addedTracks,
  }
}

export interface TrackBatch {
  type?: 'new' | 'purchased'
  tracks: unknown
}

export interface SetupTracksResult {
  addedTracks: number[]
  addedSources: number[]
}

export const setupBeatportTracks = async (
  trackBatches: TrackBatch[],
  skipOld = false,
  userIds: number[],
): Promise<SetupTracksResult> => {
  let addedSources: number[] = []
  let addedTracksAgg: number[] = []

  for (const { type = 'new', tracks } of trackBatches) {
    const { sourceId, addedTracks } = await (
      type === 'new'
        ? (tracks: unknown) => addNewBeatportTracksToDb(tracks, skipOld, userIds)
        : (tracks: unknown) => addPurchasedBeatportTracksToDb(tracks, userIds)
    )(tracks)
    addedSources.push(sourceId)
    addedTracksAgg = [...addedTracksAgg, ...addedTracks]
  }

  return {
    addedTracks: addedTracksAgg,
    addedSources,
  }
}

export const teardownTracks = async ({ addedTracks, addedSources }: SetupTracksResult) => {
  const [{ artistIds }] = await queryArtistsForTracks(addedTracks)
  const [{ labelIds }] = await queryLabelsForTracks(addedTracks)
  const [{ releaseIds }] = await queryReleasesForTracks(addedTracks)
  await removeTracks(addedTracks)
  await removeArtists(artistIds)
  await removeLabels(labelIds)
  await removeReleases(releaseIds)
  await removeSources(addedSources)
}
