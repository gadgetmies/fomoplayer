import type { Writable } from 'stream'
import fomoplayerShared = require('fomoplayer_shared')
import config = require('../config')
const { apiURL } = config
import { queryLongestPreviewForTrack, searchForArtistsAndLabels } from './db'
import { searchForTracks, searchForTracksResponse } from './shared/db/search'
import { queryPreviewDetails } from './shared/db/preview'
import { queryCartDetails, queryCartOwner } from './shared/db/cart'
import { queryCartDetailsByUuid, verifyEmail, queryEmbedding } from './db'
import { getStoreDetailsFromUrl } from './stores/logic'
import { modules as storeModules } from './stores/store-modules'
import { queryEntityDetails } from './shared/db/entities'
import { make, encodePNGToStream } from 'pureimage'
import converter = require('hsl-to-rgb-for-reals')

const logger = fomoplayerShared.logger(__filename)

export const getStorePreviewRedirectForTrack = async (id: number | string, format: string, skip?: number | string) => {
  // TODO(types): queryLongestPreviewForTrack takes (id, stores, format, skip) and returns { url, previewId }, so this
  // call passes the arguments one place off and reads fields that do not exist; the function has no caller
  const { storeCode, storeTrackId } = (await (queryLongestPreviewForTrack as (...args: unknown[]) => Promise<any>)(
    id,
    format,
    skip,
  )) as { storeCode: string; storeTrackId: string } // eslint-disable-line @typescript-eslint/no-explicit-any -- see TODO
  return `${apiURL}/stores/${storeCode}/tracks/${storeTrackId}/preview.${format}`
}

export { searchForTracks, searchForTracksResponse }

export const getFollowDetails = async (query: string, stores: string[] | undefined) => {
  let details: unknown[]
  if (query.match('^https://') !== null) {
    let detailsFromURL: Awaited<ReturnType<typeof getStoreDetailsFromUrl>>
    try {
      detailsFromURL = await getStoreDetailsFromUrl(query, stores)
    } catch (e) {
      return []
    }
    if (!stores!.includes(detailsFromURL.storeName)) {
      return []
    }
    details = await storeModules[detailsFromURL.storeName].logic.getFollowDetails(detailsFromURL)
  } else {
    details = await searchForArtistsAndLabels(query, stores)
  }
  if (details.length > 0) {
    return details
  }

  return []
}

export const getPreview = async (
  id: number | string,
  stores: string[] | null | undefined,
  format: string,
  offset?: number | string,
) => {
  const { url, previewId } = await queryLongestPreviewForTrack(id, stores, format, offset)
  if (url !== null) {
    return url
  } else {
    return (await queryPreviewDetails(previewId))[0].url
  }
}

// A cart by its uuid for its owner, or for anyone when it is public. Only the owner gets the review fields, and only
// for the owner is the `review` filter applied.
export const getCartDetails = async (
  uuid: string,
  userId: number | undefined,
  stores: string[] | null | undefined = undefined,
  tracksFilter: { since?: string; offset?: number; limit?: number; all?: boolean },
  review: string | undefined = undefined,
) => {
  logger.info(`Getting cart details for user: ${userId}, uuid: ${uuid}`)
  if (!/^[0-9a-f-]{36}$/i.test(String(uuid))) return null
  const details = await queryCartDetailsByUuid(uuid)
  if (!details) return null
  const { isPublic, id } = details
  logger.info(`Cart is public: ${isPublic}, id: ${id}`)
  const [{ ownerUserId }] = await queryCartOwner(id)
  logger.info(`Cart owner: ${ownerUserId}`)
  if (!isPublic && ownerUserId !== userId) {
    return null
  }
  const isOwner = userId !== undefined && ownerUserId === userId
  // `as never`: queryCartDetails is still JavaScript, so TypeScript infers `undefined` for its `stores` default
  return await queryCartDetails(id, stores as never, tracksFilter as never, { includeReview: isOwner, review: review as never })
}

export { queryEntityDetails as getEntityDetails, verifyEmail }

const embeddingLength = 1280

export const getEmbeddingImage = async (id: number | string, stream: Writable) => {
  try {
    const embedding = await queryEmbedding(id)
    if (!embedding) return false
    const embeddingVector = JSON.parse(embedding)
    const canvas = make(embeddingVector.length, 10, {})
    const ctx = canvas.getContext('2d')
    const max = Math.max(...embeddingVector)
    const min = Math.min(...embeddingVector)
    for (let i = 0; i < embeddingLength; ++i) {
      const normalizedValue = (embeddingVector[i] - min) / (max - min)
      const color = converter((100 * normalizedValue + 270) % 360, 1, 0.5)
      ctx.fillStyle = `#${color.map((i: number) => (i || 0).toString(16).padStart(2, '0')).join('')}`
      ctx.fillRect(i, 0, 1, canvas.height)
    }
    await encodePNGToStream(canvas, stream)
    return true
  } catch (e) {
    logger.error(e)
    return false
  }
}
