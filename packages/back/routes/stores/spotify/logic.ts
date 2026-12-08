import fomoplayerShared = require('fomoplayer_shared')
import { BadRequest } from '../../shared/httpErrors'
import { spotifyApi, storeName, storeCode, requestUserFollowedArtists, requestUserPlaylists } from '../../shared/spotify'
import { spotifyTracksTransform, spotifyAlbumTracksTransform } from 'fomoplayer_browser_extension/src/js/transforms/spotify'
import * as R from 'ramda'
import * as L from 'partial.lenses'
import { processChunks } from '../../shared/requests'
import { addArtistsToUserFollowed } from '../../shared/spotify'
import { getStoreDetailsFromUrls } from '../logic'

const logger = fomoplayerShared.logger(__filename)

export const storeUrl = 'https://www.spotify.com'
export { storeName }

export const getUserPlaylists = async (userId: number) => {
  logger.info('Fetching user playlists from Spotify', { userId })
  try {
    return await requestUserPlaylists(userId)
  } catch (e) {
    logger.error(`Fetching user (${userId}) playlists from Spotify failed`, e)
    throw e
  }
}

export const getUserFollowedArtists = async (userId: number) => {
  logger.info("Fetching user's followed artists from Spotify", { userId })
  try {
    return await requestUserFollowedArtists(userId)
  } catch (e) {
    logger.error(`Fetching user (${userId}) followed artists from Spotify failed`, e)
    throw e
  }
}

export const followArtists = async (userId: number, artistUrls: string[]) => {
  logger.info(`Following Spotify artists for user ${userId}`, { artistUrls })
  try {
    const artistIds = (await getStoreDetailsFromUrls(artistUrls, [storeName])).map(({ id }) => id)
    await addArtistsToUserFollowed(userId, artistIds)
  } catch (e) {
    logger.error(`Following Spotify artists for user (${userId}) failed`, e)
    throw e
  }
}

export const getPlaylistDetails = async (playlistId: string) => {
  const details = await spotifyApi.getPlaylist(playlistId)
  const {
    name: title,
    owner: { display_name: author },
  } = details.body

  return { title, author }
}

export const getPlaylistDetailsWithTracks = async (playlistUrl: string) => {
  const playlistId = getPlaylistId(playlistUrl)
  const generator = getPlaylistTracks({ playlistStoreId: playlistId })
  let tracks: TransformedTrack[] = []
  for await (const { tracks: t } of generator) {
    tracks = [...tracks, ...t]
  }
  logger.info(`Got ${tracks.length} tracks for playlist ${playlistId}`)

  const details = await getPlaylistDetails(playlistId)
  return { ...details, tracks }
}

export const getArtistDetails = async (url: string) => {
  // TODO: get regex from db
  const artistId = url.match('^https://(api|open).spotify.com/(v1/)?artists?/([0-9A-Za-z]+)')![3]
  const res = await spotifyApi.getArtist(artistId)
  const {
    body: { name, genres, id },
  } = res
  return { id, name, genres: genres.map((name: string) => ({ name, id: name })), url }
}

const getArtistsDetails = async (artistIds: string[]) => {
  const {
    body: { artists },
  } = await spotifyApi.getArtists(artistIds)
  return artists.map(({ genres, ...rest }: { genres: string[]; [key: string]: unknown }) => ({ genres: genres.map((name: string) => ({ name, id: name })), ...rest }))
}

export const getArtistName = async (url: string) => (await getArtistDetails(url)).name

export const getPlaylistId = (url: string) => {
  const id = url.match(/^https:\/\/open.spotify.com\/playlist\/([0-9A-Za-z]*)/)![1]
  if (!id) {
    throw new BadRequest('Invalid Spotify URL')
  }

  return id
}

export const getPlaylistName = async (url: string) => {
  const id = getPlaylistId(url)
  const { title, author } = await getPlaylistDetails(id)

  if (!title || !author) {
    throw new Error('Fetching playlist details failed')
  }

  return `${author}: ${title}`
}

export const getFollowDetails = async ({ id, type, url }: { id: string; type: string; url: string }) => {
  let name: string

  if (type === 'artist') {
    name = await getArtistName(url)
  } else if (type === 'playlist') {
    // TODO(types): getPlaylistName takes the playlist url, but receives { url, type } here (the regex of an object never matches)
    name = await getPlaylistName({ url, type } as unknown as string)
  } else {
    throw new Error('Regex type not handled in code!')
  }

  return [{ id, name, type, store: { name: storeCode }, url }]
}

export async function getTracks(trackIds: string[]) {
  const { body, statusCode } = await spotifyApi.getTracks(trackIds)

  if (statusCode !== 200) {
    const error = `Failed to fetch details for tracks: ${JSON.stringify(trackIds)}`
    logger.error(error)
    throw new Error(error)
  }

  const trackInfos = body.tracks

  if (trackInfos.length !== trackIds.length) {
    const error = `Returned tracks length does not match the length of the track ids: ${JSON.stringify(
      trackIds,
    )}, ${JSON.stringify(trackInfos)}`
    logger.error(error)
    throw new Error(error)
  }

  return trackInfos
}

export async function getTrackAudioFeatures(trackIds: string[]) {
  const { body, statusCode } = await spotifyApi.getAudioFeaturesForTracks(trackIds)

  if (statusCode !== 200) {
    const error = `Failed to fetch details for tracks: ${JSON.stringify(trackIds)}`
    logger.error(error)
    throw new Error(error)
  }

  const trackAudioFeatures = body.audio_features

  if (trackAudioFeatures.length !== trackIds.length) {
    const error = `Returned track audio feature length does not match the length of the track ids: ${JSON.stringify(
      trackIds,
    )}, ${JSON.stringify(trackAudioFeatures)}`
    logger.error(error)
    throw new Error(error)
  }

  return trackAudioFeatures
}

// The tracks `spotifyTracksTransform` produces; only the fields read here are named.
interface TransformedTrack {
  id: string
  artists: Array<{ id: string }>
  [key: string]: unknown
}

const appendTrackDetails = async (tracks: TransformedTrack[]) => {
  const trackIds = tracks.map(({ id }) => id)
  const trackInfos = await processChunks(trackIds, 50, getTracks, { concurrency: 4 })

  return tracks.map(({ id, ...rest }) => {
    const idMatch = (track: { id?: string } | null) => id === track?.id
    const info = trackInfos.find(idMatch) || ({} as { external_ids?: { isrc?: string } })

    return {
      id,
      isrc: info.external_ids?.isrc,
      ...rest,
    }
  })
}

const appendArtistDetails = async (tracks: TransformedTrack[]) => {
  const artistIds = R.uniq(L.collect([L.elems, 'artists', L.elems, 'id'], tracks))
  const artistDetails = await processChunks(artistIds, 50, getArtistsDetails, { concurrency: 4 })
  return tracks.map(({ artists, ...rest }) => {
    return {
      artists: artists.map(({ id, ...rest }) => ({
        id,
        genres: artistDetails.find(({ id: aid }) => aid === id)!.genres,
        ...rest,
      })),
      ...rest,
    }
  })
}

export const getPlaylistTracks = async function* ({ playlistStoreId }: { playlistStoreId: string }) {
  const res = await spotifyApi.getPlaylistTracks(playlistStoreId, { market: 'US' })
  const transformed = spotifyTracksTransform(res.body.items)
  if (transformed.length === 0) {
    const error = `No tracks found for playlist at ${playlistStoreId}`
    logger.error(error)
    logger.debug('Spotify API response', { firstItem: res.body.items[0], items: res.body.items })
    throw new Error(error)
  }

  yield { tracks: await appendArtistDetails(await appendTrackDetails(transformed)), errors: [] }
}

export const getArtistTracks = async function* ({ artistStoreId }: { artistStoreId: string }) {
  const albumIds = (await spotifyApi.getArtistAlbums(artistStoreId)).body.items.map(R.prop('id'))
  logger.info('Got albums for artist', { artistStoreId, albumIds })
  const albums = (await spotifyApi.getAlbums(albumIds)).body.albums
  logger.info('Got album details for artist', { artistStoreId, albums })
  const transformed = R.flatten(spotifyAlbumTracksTransform(albums))
  if (transformed.length === 0) {
    const error = `No tracks found for artist ${artistStoreId}`
    logger.error(error)
    throw new Error(error)
  }

  yield { tracks: await appendArtistDetails(await appendTrackDetails(transformed)), errors: [] }
}

// `type` (artist | label | playlist) lets the caller fetch a single category so
// results can be shown as each request completes; Spotify only contributes artists.
export const search = async (query: string, type?: string) => {
  if (type && type !== 'artist') return []
  const items = (await spotifyApi.searchArtists(query)).body.artists.items
  return items.map(({ external_urls: { spotify }, id, name, type, images }: SpotifyApi.ArtistObjectFull) => ({
    url: spotify,
    id,
    name,
    store: { name: storeCode },
    type,
    img: images[0]?.url,
  }))
}

function processIsrc([isrc]: string[]) {
  return spotifyApi.searchTracks(`isrc:${isrc}`)
}

export const getTracksForISRCs = async (isrcs: string[]) => {
  const results = (await processChunks(isrcs, 1, processIsrc, { concurrency: 4 })).flat()
  const tracks = results.map(R.path(['body', 'tracks', 'items'])).flat()
  return spotifyTracksTransform(tracks)
}
