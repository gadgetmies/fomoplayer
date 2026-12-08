if (process.env.SPOTIFY_ACCOUNTS_REDIRECT || process.env.SPOTIFY_API_REDIRECT || process.env.SPOTIFY_MOCK) {
  require('fomoplayer_shared').interceptors.spotify.init()
}

import SpotifyWebApi = require('spotify-web-api-node')
import shared = require('fomoplayer_shared')
const logger = shared.logger(__filename)
import config = require('../../config.js')
import routesDb = require('../db')
import R = require('ramda')
import L = require('partial.lenses')
import requests = require('./requests')

// `import x = require()` keeps these in place: the interceptor above must be initialised before they load.
const { authApiURL, apiURL } = config
const { queryAuthorization, upsertUserAuthorizationTokens } = routesDb
const { processChunks } = requests

export const storeName = 'Spotify'
export const storeCode = storeName.toLocaleLowerCase()

const clientId = process.env.SPOTIFY_CLIENT_ID
// The tracks of a cart as far as the Spotify sync reads them: the stores a track is in.
interface SpotifyTrackLike {
  stores: { name: string; trackId: string }[]
}

// A playlist or artist of the Spotify API as far as it is read here.
interface SpotifyEntity {
  id: string
  name: string
  external_urls: { spotify: string }
  images: { url: string }[]
}

const credentials = {
  clientId,
  clientSecret: process.env.SPOTIFY_CLIENT_SECRET,
  redirectUri: `${authApiURL || apiURL}/auth/spotify/callback`,
}

let suspendedUntil: Date | undefined = undefined
// Comparing an unset (undefined) date is false, as in the JavaScript original.
const getSuspendedUntil = () => suspendedUntil as Date

let accessTokenValid: boolean | undefined = undefined
const getAccessTokenValid = () => accessTokenValid

const injectRateLimiting = L.modify(L.query(L.when(R.is(Function))), (fn: (...args: unknown[]) => unknown) =>
  (...args: unknown[]) => {
  if (getSuspendedUntil() > new Date()) {
    throw new Error(`Too many calls to Spotify API. Waiting for rate limit to expire at ${suspendedUntil}`)
  } else if (!getAccessTokenValid()) {
    throw new Error(`Access token not valid. Waiting for refresh.`)
  } else {
    const res = fn.bind(api)(...args)
    if (res instanceof Promise) {
      return res.catch((e: any) => {
        if (e.statusCode === 429) {
          const retryAfterMs = e.headers['retry-after'] * 1000
          logger.error(`Spotify API rate limit exceeded (response status code 429), suspending for ${retryAfterMs}ms`)
          suspendedUntil = new Date(Date.now() + retryAfterMs)
          throw new Error('Too many calls to Spotify API')
        } else if (e.statusCode === 401 && accessTokenValid !== undefined) {
          accessTokenValid = undefined
          refreshToken()
          throw new Error(`Access token not valid. Scheduling refresh.`)
        } else {
          logger.error('Spotify API error', e)
          throw e
        }
      })
    } else {
      return res
    }
  }
})

const api = new SpotifyWebApi(credentials)
export const spotifyApi = injectRateLimiting(api)

const checkRatelimit = () => {
  if (getSuspendedUntil() > new Date()) {
    throw new Error(`Too many calls to Spotify API. Waiting for rate limit to expire at ${suspendedUntil}`)
  }
}

export const getApiForAuthorization = (accessToken: string, refreshToken: string | undefined = undefined) => {
  checkRatelimit()
  const api = new SpotifyWebApi(credentials)
  api.setAccessToken(accessToken)
  api.setRefreshToken(refreshToken as string) // undefined clears the refresh token
  return injectRateLimiting(api)
}

export const getApiForUser = async (userId: number) => {
  checkRatelimit()
  const { access_token, refresh_token, expires } = await queryAuthorization(userId)
  const api = getApiForAuthorization(access_token, refresh_token)
  if (new Date(expires) < new Date()) {
    const { body, statusCode } = await api.refreshAccessToken()

    if (statusCode === 200) {
      const { access_token, expires_in, scope } = body
      await upsertUserAuthorizationTokens(userId, storeName, access_token, refresh_token, expires_in, scope.split(' '))
      api.setAccessToken(access_token)
    } else {
      const errorMessage = `Refreshing access token failed for user: ${userId}`
      logger.error(`${errorMessage}: ${JSON.stringify(body)}`)
      throw new Error(errorMessage)
    }
  }
  return injectRateLimiting(api)
}

export const refreshToken = async () => {
  if (accessTokenValid !== undefined) {
    throw new Error('Access token refresh already in progress!')
  }

  checkRatelimit()
  logger.debug('Refreshing Spotify token')
  try {
    const data = await api.clientCredentialsGrant()
    api.setAccessToken(data.body['access_token'])
    const expiresIn = data.body['expires_in']
    logger.debug(`Refreshing token in ${expiresIn / 2} seconds`)
    setTimeout(
      () => {
        accessTokenValid = undefined
        refreshToken()
      },
      (expiresIn / 2) * 1000,
    )
    logger.debug('Done refreshing Spotify token')
    accessTokenValid = true
  } catch (e) {
    accessTokenValid = undefined
    logger.error(`Spotify token refresh failed`, e)
    logger.debug(`Retrying refresh in 5 minutes. ${typeof e}`)
    setTimeout(
      () => {
        accessTokenValid = undefined
        refreshToken()
      },
      5 * 60 * 1000,
    )
    throw e
  }
}

const writeScopes = ['playlist-modify-private', 'playlist-modify-public', 'user-follow-modify']
const readScopes = ['playlist-read-private', 'playlist-read-collaborative', 'user-follow-read']

export const getAuthorizationUrl = (returnPath: string, write: boolean) => {
  // Create the authorization URL
  const scopes = [...(write ? writeScopes : []), ...readScopes]
  return api.createAuthorizeURL(scopes, encodeURIComponent(`path=${returnPath}`))
}

export const requestTokens = (code: string) => spotifyApi.authorizationCodeGrant(code)

export const getSpotifyTrackUris = (tracks: SpotifyTrackLike[]) =>
  tracks
    .map(({ stores }) => stores.find(({ name }) => storeName === name))
    .filter((store): store is { name: string; trackId: string } => Boolean(store))
    .map(({ trackId }) => `spotify:track:${trackId}`)

export const setCartTracks = async (api: any, cartStoreId: string, tracks: SpotifyTrackLike[]) => {
  const spotifyTrackUrls = getSpotifyTrackUris(tracks)
  const chunks = R.splitEvery(100, spotifyTrackUrls)
  await api.replaceTracksInPlaylist(cartStoreId, chunks[0])
  for (const chunk of chunks.slice(1)) {
    await api.addTracksToPlaylist(cartStoreId, chunk)
  }
}

export const createCart = async (userId: number, cartName: string, tracks: SpotifyTrackLike[]) => {
  const api = await getApiForUser(userId)
  const { body: playlist, statusCode } = await api.createPlaylist(cartName)
  if (statusCode !== 201) {
    throw new Error('Creating Spotify playlist failed')
  }
  if (tracks.length > 0) {
    await setCartTracks(api, playlist.id, tracks)
  }

  const {
    id,
    external_urls: { spotify },
    snapshot_id,
  } = playlist
  return { id, url: spotify, versionId: snapshot_id }
}

export const removeTracksFromSyncedCart = async (
  userId: number,
  trackDetails: SpotifyTrackLike[],
  cartStoreDetails: { cartStoreId: string | null },
) => {
  const trackUris = getSpotifyTrackUris(trackDetails).map((uri) => ({
    uri,
  }))
  if (trackUris.length > 0) {
    const { cartStoreId } = cartStoreDetails
    const api = await getApiForUser(userId)
    const { snapshot_id } = await api.removeTracksFromPlaylist(cartStoreId, trackUris)
    return snapshot_id
  }
}

export const addTracksToSyncedCart = async (
  userId: number,
  trackDetails: SpotifyTrackLike[],
  cartStoreDetails: { cartStoreId: string | null },
) => {
  const trackUris = getSpotifyTrackUris(trackDetails)
  if (trackUris.length > 0) {
    const api = await getApiForUser(userId)
    const { cartStoreId } = cartStoreDetails
    const { body: playlist } = await api.getPlaylist(cartStoreId)
    const storeTrackUris = playlist.tracks.items.map(({ track: { uri } }: { track: { uri: string } }) => uri)
    const newTrackUris = R.difference(trackUris, storeTrackUris)

    if (newTrackUris.length > 0) {
      const { snapshot_id } = await api.addTracksToPlaylist(cartStoreId, newTrackUris)
      return snapshot_id
    }
  }
}

export const requestUserPlaylists = async (userId: number) => {
  const api = await getApiForUser(userId)
  const res = await api.getUserPlaylists()
  const {
    body: { items },
  } = res
  return items.map(({ id, name, external_urls: { spotify }, images }: SpotifyEntity) => ({
    id,
    name,
    url: spotify,
    img: images[0]?.url,
  }))
}

export const requestUserFollowedArtists = async (userId: number) => {
  const api = await getApiForUser(userId)
  const res = await api.getFollowedArtists()
  const {
    body: {
      artists: { items },
    },
  } = res

  return items.map(({ id, name, external_urls: { spotify }, images }: SpotifyEntity) => ({
    id,
    name,
    url: spotify,
    img: images[0]?.url,
  }))
}

export const addArtistsToUserFollowed = async (userId: number, artistIds: string[]) => {
  const api = await getApiForUser(userId)
  await processChunks(artistIds, 50, api.followArtists.bind(api), { concurrency: 4 })
}

// Initialization
;(async () => {
  try {
    await refreshToken()
  } catch (e) {
    logger.error('Initial Spotify token refresh failed')
  }
})()
