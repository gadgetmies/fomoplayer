import fomoplayerShared = require('fomoplayer_shared')
import * as R from 'ramda'
import bpApi = require('./bp-api')
// Beatport catalog entities are third-party payloads read field by field here and in the extension transforms
type BeatportEntities = any[] // eslint-disable-line @typescript-eslint/no-explicit-any

import { searchGenres, genreTop100Url } from './genres'
import { processChunks } from '../../shared/requests'
import { beatportV4TracksTransform } from 'fomoplayer_browser_extension/src/js/transforms/beatport'

const logger = fomoplayerShared.logger(__filename)

export const storeName = 'Beatport'
export const storeUrl = 'https://www.beatport.com'
export const getPlaylistId = (id: string) => id

const storefrontUrl = (type: string, slug: string, id: string | number) => `https://www.beatport.com/${type}/${slug}/${id}`

const parseEntityUrl = (url: string) => {
  const match = url.match(/^https:\/\/www\.beatport\.com\/(artist|label)\/([^/]+)\/(\d+)/)
  return match ? { type: match[1], slug: match[2], id: match[3] } : null
}

export const getPlaylistName = async ({ url }: { url: string }) => {
  const playlist = await bpApi.getPlaylist(url)
  return playlist.name
}

export const getArtistDetails = async (url: string) => {
  const parsed = parseEntityUrl(url)
  if (!parsed) {
    throw new Error(`Unable to extract Beatport details from url: ${url}`)
  }
  const { type, id, slug } = parsed
  const entity = type === 'artist' ? await bpApi.getArtist(id) : await bpApi.getLabel(id)
  return { url, name: entity.name, img: entity.image?.uri, type, id, slug: entity.slug ?? slug }
}
const getDetails = getArtistDetails

export const getArtistName = async (url: string) => (await getDetails(url)).name
export const getLabelName = getArtistName

export const getFollowDetails = async ({ id, url, type }: { id: string; url: string; type: string }) => {
  let details: { id?: string; name: string; [key: string]: unknown }

  if (type === 'artist' || type === 'label') {
    details = await getDetails(url)
  } else if (type === 'playlist') {
    details = { id: url, name: await getPlaylistName({ url }) }
  } else {
    throw new Error('Regex type not handled in code!')
  }

  return [{ id, ...details, type, store: { name: storeName }, url }]
}

export const getArtistTracks = async function* ({ artistStoreId }: { artistStoreId: string | number }) {
  const tracks = beatportV4TracksTransform(await bpApi.getArtistTracks(artistStoreId))
  if (tracks.length === 0) {
    logger.warn(`No tracks found for artist ${artistStoreId}`)
  }
  yield { tracks, errors: [] }
}

export const getLabelTracks = async function* ({ labelStoreId }: { labelStoreId: string | number }) {
  const tracks = beatportV4TracksTransform(await bpApi.getLabelTracks(labelStoreId))
  if (tracks.length === 0) {
    logger.warn(`No tracks found for label ${labelStoreId}`, { labelStoreId })
  }
  yield { tracks, errors: [] }
}

export const getPlaylistTracks = async function* ({ playlistStoreId: url }: { playlistStoreId: string }) {
  const tracks = beatportV4TracksTransform(await bpApi.getPlaylistTracks(url))
  if (tracks.length === 0) {
    logger.warn(`No tracks found for playlist at ${url}`)
  }
  yield { tracks, errors: [] }
}

// Matching genres are surfaced as their top-100 chart, which is the playlist a
// user follows to track a whole genre. The genre set is cached locally, so this
// adds no API call.
const genrePlaylistResults = (query: string) =>
  searchGenres(query).map((genre) => {
    const url = genreTop100Url(genre)
    return {
      type: 'playlist',
      id: url,
      name: `${genre.name} Top 100`,
      url,
      store: { name: storeName.toLowerCase() },
    }
  })

const mapEntities = (items: BeatportEntities, type: 'artist' | 'label') =>
  items.map((item) => ({
    type,
    id: item.id,
    name: item.name,
    img: item.image?.uri,
    url: storefrontUrl(type, item.slug, item.id),
    store: { name: storeName.toLowerCase() },
  }))

const searchEntities = async (query: string, type: 'artist' | 'label') => {
  const { artists = [], labels = [] } = await bpApi.search(query)
  return mapEntities(type === 'label' ? labels : artists, type)
}

// `type` (artist | label | playlist) lets the caller fetch a single category so
// results can be shown as each request completes; omitting it returns everything.
// The only followable Beatport 'playlists' are genre top-100s, sourced from the
// local genre cache, so the playlist category makes no API call.
export const search = async (query: string, type?: string) => {
  if (type === 'artist' || type === 'label') return searchEntities(query, type)
  if (type === 'playlist') return genrePlaylistResults(query)
  const { artists = [], labels = [] } = await bpApi.search(query)
  return [...mapEntities(artists, 'artist'), ...mapEntities(labels, 'label'), ...genrePlaylistResults(query)]
}

export const getTracksForISRCs = async (isrcs: string[]) => {
  const tracks = (
    await processChunks(
      isrcs,
      1,
      async ([trackISRC]: string[]) => beatportV4TracksTransform(await bpApi.getTracksByIsrc(trackISRC)),
      { concurrency: 1 },
    )
  ).flat()
  return R.uniq(tracks.filter(({ isrc }: { isrc: string }) => isrcs.includes(isrc)))
}
