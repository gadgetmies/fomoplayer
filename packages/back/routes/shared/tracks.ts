import type { Connection } from 'pg-using-bluebird'
import shared = require('fomoplayer_shared')
const pg = shared.db.pg
import sql from 'sql-template-strings'
import R = require('ramda')
import { setArtistUpdated, setPlaylistUpdated, setLabelUpdated, setArtistMissing, setLabelMissing } from './db/watch'
import { modules as storeModules } from '../stores/store-modules'
import BPromise = require('bluebird')
import { updateIgnoresInUserTracks } from '../shared/db/user'
const logger = shared.logger(__filename)

// A track as the store modules' transforms produce it (the fields used here).
export type IngestedTrack = StoreTrackPayload & {
  label?: StoreLabelPayload
  artists: StoreArtistPayload[]
  purchased?: unknown
}

interface FetchMetrics {
  skipped?: number
  totalReleases?: number
}

import {
  addStoreTrack,
  ensureArtistExists,
  ensureReleaseExists,
  ensureLabelExists,
  type StoreArtistPayload,
  type StoreLabelPayload,
  type StoreTrackPayload,
} from '../shared/db/store'

import {
  addPurchasedStoreTrackToUser,
  addPurchasedTracksToUsers,
  addTrackToUser as addTrackToUserDb,
  artistOnLabelInIgnore,
  addTracksToUser,
} from '../users/db.js'
import config = require('../../config')
const { apiURL, trackMaxAgeDays } = config
import { queryTracksForStoreIds, queryTrackDetails, queryStoredTracksForUrls, queryTrackIdMappingForStoreUrl } from './db/tracks'
import { queryLabelForRelease } from './db/release'

const getUsersFollowingArtist = async (storeArtistId: number) => {
  const [{ users }] = await pg.queryRowsAsync<{ users: number[] }>(
    // language=PostgreSQL
    sql`--getUsersFollowingArtist
SELECT
  ARRAY_AGG(meta_account_user_id) AS users
FROM
  store__artist_watch__user
  NATURAL JOIN store__artist_watch
WHERE
  store__artist_id = ${storeArtistId}`,
  )

  return users
}

export const getUsersFollowingLabel = async (storeLabelId: number) => {
  const [{ users }] = await pg.queryRowsAsync<{ users: number[] | null }>(
    // language=PostgreSQL
    sql`--getUsersFollowingLabel
SELECT
  ARRAY_AGG(meta_account_user_id) AS users
FROM
  store__label_watch__user
  NATURAL JOIN store__label_watch
WHERE
  store__label_id = ${storeLabelId}`,
  )

  return users || []
}

const getUsersFollowingPlaylist = async (playlistId: number) => {
  const [{ users }] = await pg.queryRowsAsync<{ users: number[] }>(
    // language=PostgreSQL
    sql`--getUsersFollowingArtist
SELECT
  ARRAY_AGG(meta_account_user_id) AS users
FROM
  user__playlist_watch
WHERE
  playlist_id = ${playlistId}`,
  )

  return users
}

// The store modules are still JavaScript: only `logic` is used here and its shape is not typed yet.
interface StoreModule {
  logic: any
}

const getStoreModule = function (storeUrl: string): StoreModule {
  const module = (Object.values(storeModules) as StoreModule[]).find((module) => module.logic.storeUrl === storeUrl)
  if (!module) {
    throw new Error('Store not found for url')
  }

  return module
}

export const addStoreTracksToUsers = async (
  storeUrl: string,
  tracks: IngestedTrack[],
  userIds: number[],
  sourceId: number,
  skipOld = true,
  type = 'tracks',
) => {
  logger.debug('Start processing received tracks', { userIds, storeUrl, skipOld, type })

  let storedTracks: { id: number; url?: string }[] = await queryStoredTracksForUrls(
    tracks.map((track) => track.url as string),
  )
  const filteredTracks = tracks.filter(({ url }) => !storedTracks.find((stored) => stored.url === url))
  if (filteredTracks.length === 0) {
    logger.debug(`All tracks already exist in database (stored count: ${storedTracks.length})`)
  }

  logger.debug(`Adding ${storedTracks.length} existing tracks to ${userIds.length} users`)
  for (const userId of userIds) {
    await BPromise.using(pg.getTransaction(), async (tx) => {
      await addTracksToUser(tx, userId, storedTracks.map(R.prop('id')), sourceId)
      // TODO: this does not take into account the ignores: does it need to?
    })
  }

  if (type === 'purchased' && storedTracks.length > 0) {
    const purchasedByUrl = new Map(tracks.map((t) => [t.url, t.purchased]))
    const purchasedItems = storedTracks
      .map(({ id, url }) => ({ trackId: id, purchased: purchasedByUrl.get(url) }))
      .filter(({ trackId }) => trackId !== undefined)
    await addPurchasedTracksToUsers(userIds, purchasedItems)
  }

  logger.debug(`Adding ${filteredTracks.length} new tracks to database`)
  for (const track of filteredTracks) {
    try {
      const trackId = await addStoreTrackToUsers(storeUrl, userIds, track, sourceId, skipOld, type)
      if (trackId) {
        storedTracks.push({ id: trackId })
      }
    } catch (e: any) {
      logger.error(`Failed to add track to users`, e)
    }
  }

  logger.debug('Updating ignored tracks')
  await BPromise.using(pg.getTransaction(), async (tx) => {
    await updateIgnoresInUserTracks(tx, userIds)
  })

  logger.debug('addStoreTracksToUsers complete')
  return storedTracks.map(R.prop('id'))
}

export const addTrackToUser = async (
  tx: Connection,
  userId: number,
  artists: { id: number }[],
  trackId: number,
  labelId: number | undefined,
  sourceId: number,
) => {
  if (await artistOnLabelInIgnore(tx, userId, artists, labelId)) {
    logger.debug('One of the artists ignored on label by user, skipping', { userId, artists, labelId })
  } else {
    await addTrackToUserDb(tx, userId, trackId, sourceId)
  }
}

const DAY_MS = 1000 * 60 * 60 * 24
// Whether an ingested track is old enough to skip. Purchased tracks and the
// skipOld=false path are never skipped. maxAgeDays is configurable via the
// TRACK_MAX_AGE_DAYS env var (see config.js).
export const isTrackTooOld = (
  track: { published?: string | null },
  {
    skipOld = true,
    type = 'tracks',
    maxAgeDays = trackMaxAgeDays,
    now = Date.now(),
  }: { skipOld?: boolean; type?: string; maxAgeDays?: number; now?: number } = {},
) => skipOld && type !== 'purchased' && now - new Date(track.published as string).getTime() > maxAgeDays * DAY_MS

const addStoreTrackToUsers = async (
  storeUrl: string,
  userIds: number[],
  track: IngestedTrack,
  sourceId: number,
  skipOld = true,
  type = 'tracks',
) => {
  return BPromise.using(pg.getTransaction(), async (tx) => {
    let labelId: number | undefined
    let releaseId: number | undefined

    if (isTrackTooOld(track, { skipOld, type })) {
      logger.info(`Track too old, skipping: ${track.id}`)
    } else {
      if (track.label) {
        labelId = (await ensureLabelExists(tx, storeUrl, track.label, sourceId)).labelId
      }

      let artists: Awaited<ReturnType<typeof ensureArtistExists>>[] = []
      for (const artist of track.artists) {
        // TODO: match by release / isrc
        const res = await ensureArtistExists(tx, storeUrl, artist, sourceId)
        artists.push(res)
      }

      if (track.release) {
        releaseId = await ensureReleaseExists(tx, storeUrl, track.release, artists, sourceId)
      }

      if (releaseId) {
        labelId = (await queryLabelForRelease(tx, releaseId)) || labelId
      }

      const trackId = await addStoreTrack(tx, storeUrl, labelId, releaseId, artists, track, sourceId)

      for (const userId of userIds) {
        await addTrackToUser(tx, userId, artists, trackId, labelId, sourceId)

        if (type === 'purchased') {
          await addPurchasedStoreTrackToUser(tx, userId, track)
        }
      }

      logger.debug(`Stored track: ${trackId}`)
      return trackId
    }
    // TODO: Update materialized views
  })
}

export const updateArtistTracks = async (
  storeUrl: string,
  details: any, // the follow's row as the job runner builds it: storeArtistId, url, ...
  sourceId: number,
  metrics: FetchMetrics = {},
) => {
  const storeModule = getStoreModule(storeUrl)
  const users = await getUsersFollowingArtist(details.storeArtistId)
  let combinedErrors: any[] = [] // [message, details] pairs; the details differ per error

  logger.debug(`Processing tracks for artist: ${details.url}`)
  try {
    const generator = await storeModule.logic.getArtistTracks(details)
    for await (const { tracks, errors, skipped = 0, totalReleases = 0 } of generator) {
      if (errors.length > 0) {
        logger.error(`Errors in fetching tracks for artist (${details.url}): ${JSON.stringify(errors)}`)
      }

      if (skipped) metrics.skipped = (metrics.skipped || 0) + skipped
      if (totalReleases) metrics.totalReleases = (metrics.totalReleases || 0) + totalReleases

      logger.debug(`Found ${tracks.length} tracks for ${JSON.stringify(details)}`)

      try {
        combinedErrors = combinedErrors.concat(errors)
        await addStoreTracksToUsers(storeUrl, tracks, users, sourceId)
      } catch (e: any) {
        const error = [`Failed to add artist tracks to users`, { error: e.toString(), sourceId, details }]
        combinedErrors.push(error)
        logger.error(`${error[0]}, error: ${JSON.stringify(error[1]).substring(0, 800)}, stack: ${e.stack}`)
      }
    }
  } catch (e: any) {
    const statusCode = e.statusCode || e.response?.statusCode || e.response?.status
    if (e.isRateLimit) {
      // The store logs the rate limit once when it starts; here it is only
      // handed to the job runner, which stops the run.
      const requestCount = e.requestCount || 'unknown'
      combinedErrors.push([
        `Rate limited while fetching artist tracks`,
        { error: e.toString(), sourceId, details, requestCount, isRateLimit: true, retryAfter: e.retryAfter },
      ])
      logger.debug(`Rate limited while fetching artist tracks: ${details.url || details.playlistStoreId}`)
      return combinedErrors
    }
    if (statusCode === 404) {
      const error = [`Artist not found in store (404)`, { error: e.toString(), sourceId, details }]
      combinedErrors.push(error)
      logger.warn(`Artist not found in store (404): ${details.url}, marking as missing`)
      try {
        await setArtistMissing(details.storeArtistId)
      } catch (markError: any) {
        logger.error(`Failed to mark artist as missing: ${markError.toString()}`)
        combinedErrors.push([`Failed to mark artist as missing`, { error: markError.toString(), details }])
      }
      logger.debug(`Processing tracks for artist: ${details.url} stopped due to 404. Errors: ${JSON.stringify(combinedErrors)}`)
      return combinedErrors
    }
    throw e
  }

  if (combinedErrors.length === 0) {
    await setArtistUpdated(details.storeArtistId)
  }

  logger.debug(`Processing tracks for artist: ${details.url} done. Errors: ${JSON.stringify(combinedErrors)}`)

  return combinedErrors
}

export const updateLabelTracks = async (
  storeUrl: string,
  details: any, // the follow's row as the job runner builds it: storeLabelId, url, ...
  sourceId: number,
  metrics: FetchMetrics = {},
) => {
  logger.debug(`Updating label tracks: ${details.url}`)
  const storeModule = getStoreModule(storeUrl)
  let users: number[]
  try {
    users = await getUsersFollowingLabel(details.storeLabelId)
    logger.debug(`Found ${users.length} users following label ${details.url}`)
  } catch (e: any) {
    const error = ['Error fetching user follows for label', { error: e.toString(), sourceId, details }]
    logger.error(`${error[0]}, error: ${JSON.stringify(error[1]).substring(0, 800)}, stack: ${e.stack}`)
    return [error]
  }

  logger.debug(`Processing tracks for label: ${details.url}`)
  let combinedErrors: any[] = [] // [message, details] pairs; the details differ per error
  try {
    const generator = storeModule.logic.getLabelTracks(details)
    for await (const { tracks, errors, skipped = 0, totalReleases = 0 } of generator) {
      if (errors.length > 0) {
        logger.error(`Errors in fetching tracks for label (${details.url}): ${JSON.stringify(errors)}`)
      }

      if (skipped) metrics.skipped = (metrics.skipped || 0) + skipped
      if (totalReleases) metrics.totalReleases = (metrics.totalReleases || 0) + totalReleases

      logger.debug(`Found ${tracks.length} tracks for ${JSON.stringify(details)}`)

      try {
        combinedErrors = combinedErrors.concat(errors)
        logger.debug(`Processing ${tracks.length} tracks`)
        await addStoreTracksToUsers(storeUrl, tracks, users, sourceId)
      } catch (e: any) {
        const error = [`Failed to add label tracks to users`, { error: e.toString(), tracks, details }]
        combinedErrors.push(error)
        logger.error(`${error[0]}, error: ${JSON.stringify(error[1]).substring(0, 800)}, stack: ${e.stack}`)
      }
    }
  } catch (e: any) {
    const statusCode = e.statusCode || e.response?.statusCode || e.response?.status
    if (e.isRateLimit) {
      // The store logs the rate limit once when it starts; here it is only
      // handed to the job runner, which stops the run.
      const requestCount = e.requestCount || 'unknown'
      combinedErrors.push([
        `Rate limited while fetching label tracks`,
        { error: e.toString(), sourceId, details, requestCount, isRateLimit: true, retryAfter: e.retryAfter },
      ])
      logger.debug(`Rate limited while fetching label tracks: ${details.url || details.playlistStoreId}`)
      return combinedErrors
    }
    if (statusCode === 404) {
      const error = [`Label not found in store (404)`, { error: e.toString(), sourceId, details }]
      combinedErrors.push(error)
      logger.warn(`Label not found in store (404): ${details.url}, marking as missing`)
      try {
        await setLabelMissing(details.storeLabelId)
      } catch (markError: any) {
        logger.error(`Failed to mark label as missing: ${markError.toString()}`)
        combinedErrors.push([`Failed to mark label as missing`, { error: markError.toString(), details }])
      }
      logger.debug(`Processing tracks for label: ${details.url} stopped due to 404. Errors: ${JSON.stringify(combinedErrors)}`)
      return combinedErrors
    }
    throw e
  }

  if (combinedErrors.length === 0) {
    try {
      await setLabelUpdated(details.storeLabelId)
    } catch (e: any) {
      logger.error('Error setting label updated')
    }
  }

  logger.debug(`Processing tracks for label: ${details.url} done. Errors: ${JSON.stringify(combinedErrors)}`)

  return combinedErrors
}

export const updatePlaylistTracks = async (
  storeUrl: string,
  details: any, // the follow's row as the job runner builds it: playlistId, url, ...
  sourceId: number,
) => {
  const err: any[] = [] // [message, details] pairs; the details differ per error
  const storeModule = getStoreModule(storeUrl)
  const users = await getUsersFollowingPlaylist(details.playlistId)

  try {
    const generator = await storeModule.logic.getPlaylistTracks(details)
    for await (const { tracks, errors } of generator) {
      err.push(...errors)
      try {
        await addStoreTracksToUsers(storeUrl, tracks, users, sourceId)
      } catch (e: any) {
        const error = [`Failed to add playlist tracks to users`, { error: e.toString(), tracks, sourceId, details }]
        err.push(error)
        logger.error(`${error[0]}, error: ${JSON.stringify(error[1]).substring(0, 800)}, stack: ${e.stack}`)
      }
    }
  } catch (e: any) {
    if (e.isRateLimit) {
      // The store logs the rate limit once when it starts; here it is only
      // handed to the job runner, which stops the run.
      const requestCount = e.requestCount || 'unknown'
      err.push([
        `Rate limited while fetching playlist tracks`,
        { error: e.toString(), sourceId, details, requestCount, isRateLimit: true, retryAfter: e.retryAfter },
      ])
      logger.debug(`Rate limited while fetching playlist tracks: ${details.url || details.playlistStoreId}`)
      return err
    }
    throw e
  }

  if (err.length === 0) {
    await setPlaylistUpdated(details.playlistId)
  }

  return err
}

export const getTracksForStoreIds = queryTracksForStoreIds
export const getTrackDetails = queryTrackDetails
export const getTrackIdMappingForStoreUrl = queryTrackIdMappingForStoreUrl
