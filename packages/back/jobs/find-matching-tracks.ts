import shared = require('fomoplayer_shared')
const pg = shared.db.pg
import sql from 'sql-template-strings'
import R = require('ramda')
import { insertSource } from './watches/shared/db'
import { addStoreTracksToUsers, getUsersFollowingLabel } from '../routes/shared/tracks'
const logger = shared.logger(__filename)

import beatportModule = require('../routes/stores/beatport/logic')
import spotifyModule = require('../routes/stores/spotify/logic')

interface MissingTrack {
  id: number
  isrc: string
  stores: { id: number; name: string }[]
}

async function processMissingBeatportTracks(missingFromBeatport: MissingTrack[] | undefined, sourceId: number) {
  logger.debug('Prosessing missing Beatport tracks', { missingFromBeatport })
  let beatportTracks: any[] = [] // Beatport API tracks (JS module, shape not typed yet)
  try {
    beatportTracks = missingFromBeatport
      ? await beatportModule.getTracksForISRCs(missingFromBeatport.map(R.prop('isrc')))
      : []
    logger.debug('Beatport tracks for ISRCs', { beatportTracks })
    const beatportLabelTracks = R.groupBy(R.path(['label', 'id']) as (track: any) => string)(beatportTracks)
    for (const [labelId, tracks] of Object.entries(beatportLabelTracks)) {
      // TODO: optimise to use only one query
      if (labelId === undefined) {
        continue
      }
      const users = await getUsersFollowingLabel(labelId as unknown as number) // the label id is a string key; SQL casts it
      logger.debug('Adding missing tracks to users following label', { labelId, users, tracks })
      await addStoreTracksToUsers(beatportModule.storeUrl, tracks!, users, sourceId, false)
    }
    logger.debug('Beatport tracks added to users', { beatportTracks })
    return { errors: [] as { message: string; stack?: string }[] }
  } catch (e) {
    logger.error('Beatport ISRC search failed', e)
    return { errors: [{ message: (e as Error).message, stack: (e as Error).stack }] }
  }
}

async function processMissingSpotifyTracks(missingFromSpotify: MissingTrack[] | undefined, sourceId: number) {
  logger.debug('Prosessing missing Spotify tracks', { missingFromSpotify })
  let spotifyTracks: any[] = [] // Spotify API tracks (JS module, shape not typed yet)
  try {
    spotifyTracks = missingFromSpotify
      ? await spotifyModule.getTracksForISRCs(missingFromSpotify.map(R.prop('isrc')))
      : []
    logger.debug('Spotify tracks for ISRCs', { spotifyTracks })
    await addStoreTracksToUsers(spotifyModule.storeUrl, spotifyTracks, [], sourceId, false)
    logger.debug('Spotify tracks added to users', { spotifyTracks })
    return { errors: [] as { message: string; stack?: string }[] }
  } catch (e) {
    logger.error('Spotify ISRC search failed', e)
    return { errors: [{ message: (e as Error).message, stack: (e as Error).stack }] }
  }
}

export const findMatchingTracks = async (jobDetails: unknown) => {
  logger.debug('findMatchingTracks', { jobDetails })
  const sourceId = await insertSource({ operation: 'findMatchingTracks', jobDetails })

  const missingFromOneStore = await pg.queryRowsAsync<MissingTrack>(sql`
    -- findMatchingTracks
    SELECT track_id                                                         AS id
         , track_isrc                                                       AS isrc
         , ARRAY_AGG(JSON_BUILD_OBJECT('id', store_id, 'name', store_name)) AS stores
    FROM
      track
      NATURAL JOIN store__track
      NATURAL JOIN store
    WHERE store_name IN ('Spotify', 'Beatport')
      AND track_isrc IS NOT NULL
      AND (
        track_isrc_update_time IS NULL
        OR track_isrc_update_time < NOW() - INTERVAL '1 day'
      )
      AND store__track_released > NOW() - INTERVAL '1 year'
    GROUP BY track_id, track_isrc, track_isrc_update_time
    HAVING COUNT(store_id) < 2
    ORDER BY track_isrc_update_time DESC
    LIMIT 200
  `)

  // TODO: move to SQL
  const missing = Object.values(R.groupBy(R.path(['stores', 0, 'id']) as (track: MissingTrack) => string)(missingFromOneStore))
  const missingFromBeatport = missing.find(R.pathEq('Spotify', ['0', 'stores', 0, 'name']))
  const missingFromSpotify = missing.find(R.pathEq('Beatport', ['0', 'stores', 0, 'name']))

  await pg.queryAsync(sql`
    UPDATE track
    SET track_isrc_update_time = NOW()
    WHERE track_id = ANY (${missingFromOneStore.map(R.prop('id'))})
  `)

  const [{ errors: beatportErrors }, { errors: spotifyErrors }] = await Promise.all([
    processMissingBeatportTracks(missingFromBeatport, sourceId),
    processMissingSpotifyTracks(missingFromSpotify, sourceId),
  ])

  const errors = [...beatportErrors, ...spotifyErrors]
  if (errors.length > 0) {
    logger.error('findMatchingTracks failed', { errors })
    return { success: false, errors }
  }

  return { success: true }
}
