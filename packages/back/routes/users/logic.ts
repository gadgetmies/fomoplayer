// A followed or followed-to-be artist or label as the store modules describe it.
interface StoreEntity {
  url: string
  id?: string
  name?: string
  [key: string]: unknown
}

import fomoplayerShared = require('fomoplayer_shared')
import BPromise = require('bluebird')
import R = require('ramda')
import { scheduleEmail } from '../../services/mailer'
import { renderVerification } from '../../services/email-templates'
import { insertUserPlaylistFollow } from '../shared/db/user'
import { updateArtistTracks, updatePlaylistTracks, updateLabelTracks, addStoreTracksToUsers as addStoreTracksToUsersShared } from '../shared/tracks'
import type { IngestedTrack } from '../shared/tracks'
import { getStoreModuleForArtistByUrl, getStoreModuleForLabelByUrl } from '../shared/stores'
import { NotFound, Forbidden } from '../shared/httpErrors'
import { modules as storeModules } from '../stores/store-modules'
import { ensureArtistExists, ensureLabelExists } from '../shared/db/store'
import type { StoreArtistPayload, StoreLabelPayload } from '../shared/db/store'
import type { FollowType } from './db'
import { addArtistOnLabelToIgnore, addArtistsToIgnore as addArtistsToIgnoreInDb, addLabelsToIgnore as addLabelsToIgnoreInDb, artistOnLabelInIgnore, addReleasesToIgnore as addReleasesToIgnoreInDb, addStoreArtistWatch, addStoreLabelWatch, deletePlaylistFollowFromUser, queryFollowOwner, queryUserArtistFollows, queryUserLabelFollows, queryUserPlaylistFollows, queryUserArtistOnLabelIgnores, queryUserLabelIgnores, queryUserArtistIgnores, queryArtistFollowSuggestions, queryLabelFollowSuggestions, addArtistFollowSuggestionIgnore, addLabelFollowSuggestionIgnore, deleteArtistFollowSuggestionIgnore, deleteLabelFollowSuggestionIgnore, queryUserTracks, deleteArtistWatchesFromUser, deleteArtistWatchFromUser, deleteLabelWatchesFromUser, deleteLabelWatchFromUser, deleteArtistOnLabelIgnoreFromUser, deleteArtistsOnLabelsIgnores, deleteLabelIgnoreFromUser, deleteArtistIgnoreFromUser, setAllHeard, setTrackHeard, queryHeardStatusForStoreIds, setFollowStarred as setFollowStarredInDb, queryUserScoreWeights, updateUserScoreWeights, updateNotifications as updateNotificationsInDb, queryNotifications, addPurchasedTracksToUsers, queryUserSettings, upsertEmail, getEmailVerificationCode, queryStoreArtistIds, queryStoreLabelIds, queryAuthorizations, deleteAuthorization } from './db'
import config = require('../../config')
const { apiURL } = config
import { updateIgnoresInUserTracks } from '../shared/db/user'
import { deleteUserCartStoreDetails } from '../shared/cart'
import { insertSource } from '../../jobs/watches/shared/db'
import { getStoreDetailsFromUrl } from '../stores/logic'
const pg = fomoplayerShared.db.pg
const logger = fomoplayerShared.logger(__filename)

export const getUserTracks = queryUserTracks
export const getUserArtistFollows = queryUserArtistFollows
export const getUserLabelFollows = queryUserLabelFollows
export const getUserPlaylistFollows = queryUserPlaylistFollows

export const getUserArtistOnLabelIgnores = queryUserArtistOnLabelIgnores
export const getUserLabelIgnores = queryUserLabelIgnores
export const getUserArtistIgnores = queryUserArtistIgnores

export const getArtistFollowSuggestions = queryArtistFollowSuggestions
export const getLabelFollowSuggestions = queryLabelFollowSuggestions


export const removeArtistFollowSuggestionIgnore = deleteArtistFollowSuggestionIgnore
export const removeLabelFollowSuggestionIgnore = deleteLabelFollowSuggestionIgnore

// Resolve cover images for follow suggestions on demand. We don't persist entity
// artwork, so images are fetched live from the originating store (the same source
// the follow-search results use). This is best-effort: any failure (store
// unreachable, rate limited, parse error) yields a null image rather than failing
// the request, and each lookup is time-boxed so a slow store can't hang the page.
const SUGGESTION_IMAGE_TIMEOUT_MS = 8000
const withTimeout = <T>(promise: Promise<T>, ms: number) =>
  Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Suggestion image lookup timed out')), ms)),
  ])

export const getFollowSuggestionImages = async (urls: unknown[] | null | undefined) => {
  const uniqueUrls = [...new Set((urls ?? []).filter((url): url is string => typeof url === 'string' && url.length > 0))]
  return BPromise.map(
    uniqueUrls,
    async (url: string) => {
      try {
        const details = await getStoreDetailsFromUrl(url)
        const storeModule =
          storeModules[details.storeName] || storeModules[details.storeName?.toLowerCase()]
        if (!storeModule) return { url, img: null }
        const [resolved] = await withTimeout(storeModule.logic.getFollowDetails(details), SUGGESTION_IMAGE_TIMEOUT_MS)
        return { url, img: resolved?.img ?? null }
      } catch (e) {
        logger.warn(`Failed to resolve suggestion image for ${url}`, e)
        return { url, img: null }
      }
    },
    { concurrency: 6 },
  )
}

export const removeArtistOnLabelIgnoreFromUser = deleteArtistOnLabelIgnoreFromUser
export const removeLabelIgnoreFromUser = deleteLabelIgnoreFromUser
export const removeArtistIgnoreFromUser = deleteArtistIgnoreFromUser


export const getTracksM3u = (userId: number) =>
  queryUserTracks(userId).then(({ lists }) => {
    const userTracks = lists.new.tracks
    return (
      '[playlist]\n\n' +
      userTracks
        .map(R.path(['previews', 0, 'url']))
        .map((row, i) => `File${i + 1}=${row}\nLength${i + 1}=5`)
        .join('\n\n')
        .concat(`\n\nNumberOfEntries=${userTracks.length}\nVersion=2\n`)
    )
  })



export const getHeardStatusForStoreIds = queryHeardStatusForStoreIds



export const addArtistsOnLabelsToIgnore = (userId: number, { artistIds, labelIds }: { artistIds: number[]; labelIds: number[] }) =>
  BPromise.using(pg.getTransaction(), async (tx) => {
    const ids = (
      await BPromise.map(R.xprod(artistIds, labelIds), ([artistId, labelId]) =>
        addArtistOnLabelToIgnore(tx, artistId, labelId, userId),
      )
    // TODO(types): the query returns `user__artist__label_ignore_id`, so the ids are all undefined
    ).map(([row]) => (row as unknown as { user__artist__label_ignore: number }).user__artist__label_ignore)
    await updateIgnoresInUserTracks(tx, [userId])
    return ids
  })

export const removeArtistsOnLabelsIgnores = async (artistOnLabelIgnoreIds: number[]) => {
  await deleteArtistsOnLabelsIgnores(artistOnLabelIgnoreIds)
}

export const addArtistsToIgnore = async (userId: number, artistIds: Array<number | string>) =>
  BPromise.using(pg.getTransaction(), async (tx) => {
    await addArtistsToIgnoreInDb(tx, artistIds, userId)
    await updateIgnoresInUserTracks(tx, [userId])
  })

export const addLabelsToIgnore = async (userId: number, labelIds: Array<number | string>) =>
  BPromise.using(pg.getTransaction(), async (tx) => {
    await addLabelsToIgnoreInDb(tx, labelIds, userId)
    await updateIgnoresInUserTracks(tx, [userId])
  })

export const addReleasesToIgnore = async (userId: number, releaseIds: Array<number | string>) =>
  BPromise.using(pg.getTransaction(), async (tx) => {
    await addReleasesToIgnoreInDb(tx, releaseIds, userId)
    await updateIgnoresInUserTracks(tx, [userId])
  })

export const removeArtistWatchesFromUser = deleteArtistWatchesFromUser
export const removeArtistWatchFromUser = deleteArtistWatchFromUser
export const removeLabelWatchesFromUser = deleteLabelWatchesFromUser
export const removeLabelWatchFromUser = deleteLabelWatchFromUser

export const addStoreArtistToUser = async (storeUrl: string, userId: number, artist: StoreEntity, sourceId: number | null | undefined) => {
  return BPromise.using(pg.getTransaction(), async (tx) => {
    const { id: artistId, storeArtistId } = await ensureArtistExists(tx, storeUrl, artist as StoreArtistPayload, sourceId as number) // callers pass the ids the old JavaScript did
    logger.debug(`Ensured artist exists: id: ${artistId}, storeid: ${storeArtistId}, store url: ${storeUrl}`)
    const followId = await addStoreArtistWatch(tx, userId, storeArtistId)
    return { artistId, followId, storeArtistId }
  })
}

export const addStoreLabelToUser = async (storeUrl: string, userId: number, label: StoreEntity, sourceId: number | null | undefined) => {
  return BPromise.using(pg.getTransaction(), async (tx) => {
    const { storeLabelId, labelId } = await ensureLabelExists(tx, storeUrl, label as StoreLabelPayload, sourceId as number | null)
    // TODO(types): addStoreLabelWatch takes (tx, userId, storeLabelId); the extra sourceId argument is ignored
    const followId = await (addStoreLabelWatch as (...args: unknown[]) => Promise<number>)(tx, userId, storeLabelId, sourceId)
    return { labelId, followId, storeLabelId }
  })
}

export const removePlaylistFollowFromUser = async (userId: number, playlistId: number | string) =>
  deletePlaylistFollowFromUser(userId, playlistId)

export const addArtistFollowsWithIds = async (artistIds: number[], userId: number) => {
  const addedFollows: Array<{ artist: string; follow: string }> = []
  for (const artistId of artistIds) {
    await BPromise.using(pg.getTransaction(), async (tx) => {
      const storeArtistIds = await queryStoreArtistIds(tx, artistId)
      for (const storeArtistId of storeArtistIds) {
        // TODO(types): not awaited, so `followId` is a Promise and the follow url below ends in `[object Promise]`
        const followId = addStoreArtistWatch(tx, userId, storeArtistId)
        addedFollows.push({
          artist: `${apiURL}/artists/${artistId}`,
          follow: `${apiURL}/users/${userId}/follows/artists/${followId}`,
        })
      }
    })
  }

  return addedFollows
}

function getFullUrl(storeUrl: string | undefined, url: string) {
  return (storeUrl !== undefined ? storeUrl : '') + url
}

export const addArtistFollows = async (
  storeUrl: string | undefined = undefined,
  artists: Array<{ name: string; url: string }>,
  userId: number,
  sourceId: number | null | undefined,
) => {
  logger.info('addArtistFollows', { artists, userId })
  // TODO: try first to find from db
  const addedFollows: Array<{ name: string; artist: string; follow: string; url: string }> = []
  for (const { name, url } of artists) {
    const fullUrl = getFullUrl(storeUrl, url)
    const storeModule = await getStoreModuleForArtistByUrl(fullUrl)
    logger.info('artist', { name, url, fullUrl, storeName: (storeModule as unknown as { storeName?: string }).storeName }) // TODO(types): store modules have no `storeName` (it is on `logic`), so this logs undefined
    const artistDetails = await storeModule.logic.getArtistDetails(fullUrl)
    logger.info('artistDetails', artistDetails)
    const { artistId, followId, storeArtistId } = await addStoreArtistToUser(
      storeModule.logic.storeUrl,
      userId,
      artistDetails,
      sourceId,
    )
    addedFollows.push({
      name,
      artist: `${apiURL}/artists/${artistId}`,
      follow: `${apiURL}/users/${userId}/follows/artists/${followId}`,
      url: fullUrl,
    })

    process.nextTick(async () => {
      try {
        await updateArtistTracks(
          storeModule.logic.storeUrl,
          { storeArtistId, artistStoreId: artistDetails.id, url },
          sourceId as number, // as passed by the callers; undefined is not expected
        )
      } catch (e) {
        logger.error('Failed to update artist tracks', e)
      }
    })
  }

  return addedFollows
}

export const addLabelFollowsWithIds = async (labelIds: number[], userId: number) => {
  const addedFollows: Array<{ label: string; follow: string }> = []
  for (const labelId of labelIds) {
    await BPromise.using(pg.getTransaction(), async (tx) => {
      const storeLabelIds = await queryStoreLabelIds(tx, labelId)
      for (const storeLabelId of storeLabelIds) {
        // TODO(types): not awaited, so `followId` is a Promise and the follow url below ends in `[object Promise]`
        const followId = addStoreLabelWatch(tx, userId, storeLabelId)
        addedFollows.push({
          label: `${apiURL}/labels/${labelId}`,
          follow: `${apiURL}/users/${userId}/follows/labels/${followId}`,
        })
      }
    })
  }

  return addedFollows
}

export const addLabelFollows = async (
  storeUrl: string | undefined,
  labels: Array<{ name?: string; url: string }>,
  userId: number,
  sourceId: number | null | undefined,
) => {
  // TODO: try first to find from db
  const addedFollows: Array<{ label: string; follow: string }> = []
  for (const { name, url } of labels) {
    const fullUrl = getFullUrl(storeUrl, url)
    const storeModule = await getStoreModuleForLabelByUrl(fullUrl)
    const { id } = await getStoreDetailsFromUrl(fullUrl, [storeModule.logic.storeName])
    const labelDetails: StoreEntity = { url: fullUrl, id, name }

    if (name === undefined) {
      labelDetails.name = await storeModule.logic.getLabelName(id)
    }

    const { labelId, followId, storeLabelId } = await addStoreLabelToUser(
      storeModule.logic.storeUrl,
      userId,
      labelDetails,
      sourceId,
    )

    addedFollows.push({
      label: `${apiURL}/labels/${labelId}`,
      follow: `${apiURL}/users/${userId}/follows/labels/${followId}`,
    })

    process.nextTick(async () => {
      try {
        await updateLabelTracks(
          storeModule.logic.storeUrl,
          { storeLabelId, labelStoreId: labelDetails.id, url },
          sourceId as number, // as passed by the callers; undefined is not expected
        )
      } catch (e) {
        logger.error('Failed to update label tracks', e)
      }
    })
  }

  return addedFollows
}

export const addPlaylistFollows = async (playlists: Array<{ url: string }>, userId: number, sourceId: number | null | undefined) => {
  // TODO: try first to find from db
  const addedPlaylists: Array<{ playlist: string; follow: string }> = []
  for (const { url } of playlists) {
    const { storeName, type, id } = await getStoreDetailsFromUrl(url)
    const storeModule = storeModules[storeName]
    const [{ id: playlistStoreId, name }] = await storeModule.logic.getFollowDetails({ id, url, type })
    const { playlistId, followId } = await insertUserPlaylistFollow(userId, storeName as never, playlistStoreId, name, type as never)

    addedPlaylists.push({
      playlist: `${apiURL}/playlists/${playlistId}`,
      follow: `${apiURL}/users/${userId}/follows/playlists/${followId}`,
    })

    process.nextTick(async () => {
      try {
        await updatePlaylistTracks(storeModule.logic.storeUrl, { playlistId, id, url, type, playlistStoreId }, sourceId as number)
      } catch (e) {
        logger.error('Failed to update playlist tracks', e)
      }
    })
  }

  return addedPlaylists
}

export const setFollowStarred = async (userId: number, type: FollowType, followId: number | string, starred: boolean) => {
  await verifyFollowOwnership(userId, type, followId)
  await setFollowStarredInDb(type, followId, starred)
}

export const addPurchasedTracksToUser = async (userId: number, trackIds: number[]) => {
  await addPurchasedTracksToUsers([userId], trackIds.map((trackId) => ({ trackId })))
}

const verifyFollowOwnership = async (userId: number, type: FollowType, followId: number | string) => {
  const rows = await queryFollowOwner(type, followId)
  if (rows.length === 0) {
    throw new NotFound('Follow with id not found!')
  } else if (rows[0].ownerUserId !== userId) {
    throw new Forbidden('Follow owner does not match the session user!')
  }
}

export const getUserScoreWeights = queryUserScoreWeights
export const setUserScoreWeights = updateUserScoreWeights

export const getNotifications = async (userId: number, stores: string[] | null | undefined) => {
  return queryNotifications(userId, stores)
}

export const updateNotifications = async (
  userId: number,
  operations: Parameters<typeof updateNotificationsInDb>[2],
) => {
  await BPromise.using(pg.getTransaction(), async (tx) => {
    await updateNotificationsInDb(tx, userId, operations)
  })

  return queryNotifications(userId, undefined)
}

export const getUserSettings = async (userId: number) => {
  return await queryUserSettings(userId)
}

export const setEmail = async (userId: number, email: string) => {
  await upsertEmail(userId, email)
  const verificationCode = await getEmailVerificationCode(userId)
  const verificationURL = `${apiURL}/verify-email/${verificationCode}`
  const { subject, contentHtml, text, category } = renderVerification({ verificationUrl: verificationURL })
  await scheduleEmail(process.env.VERIFICATION_EMAIL_SENDER as string, email, subject, text, contentHtml, category as never)
}

export const getAuthorizations = queryAuthorizations
export const removeAuthorization = async (userId: number, storeName: string) => {
  await deleteUserCartStoreDetails(userId, storeName)
  await deleteAuthorization(userId, storeName)
}

export const addStoreTracksToUsers = async (
  storeUrl: string | null | undefined,
  tracks: Array<{ trackId?: number; purchased?: string | Date | null }>,
  userIds: number[],
  sourceId: number | null | undefined,
  skipOld: boolean | undefined,
  type = 'tracks',
) => {
  let storedTracks: unknown[] = []
  if (!storeUrl) {
    await addPurchasedTracksToUsers(
      userIds,
      tracks.map((t) => ({ trackId: t.trackId as number, purchased: t.purchased })),
    )
  } else {
    const sourceId = await insertSource({
      operation: 'tracksHandler',
      type,
      storeUrl,
    })

    storedTracks = await addStoreTracksToUsersShared(storeUrl, tracks as IngestedTrack[], userIds, sourceId, skipOld, type)
  }
  return storedTracks.map((trackId) => `${apiURL}/tracks/${trackId}`)
}

export { addArtistFollowSuggestionIgnore, addLabelFollowSuggestionIgnore, setTrackHeard, setAllHeard, addArtistOnLabelToIgnore, artistOnLabelInIgnore }
