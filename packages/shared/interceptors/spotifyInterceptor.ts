import * as interceptor from './interceptor'
import type { RequestDetails } from './interceptor'
import { SpotifyUrlRegex } from '../integrations/spotify'
import spotifyTokenMock = require('./fixtures/spotify-token.json')
import spotifySearchMock = require('./fixtures/spotify-search.json')

const ACTUAL_SPOTIFY_ACCOUNTS_URL = 'https://accounts.spotify.com'
const ACTUAL_SPOTIFY_API_URL = 'https://api.spotify.com'

export const init = () => {
  const spotifyMock = process.env.SPOTIFY_MOCK
  const spotifyApiRedirect = process.env.SPOTIFY_API_REDIRECT
  const spotifyAccountsRedirect = process.env.SPOTIFY_ACCOUNTS_REDIRECT

  return interceptor.init({
    proxies: [
      {
        test: ({ url }: RequestDetails) => spotifyApiRedirect && url.startsWith(ACTUAL_SPOTIFY_API_URL),
        url: ({ url }: RequestDetails) => {
          return url.replace(ACTUAL_SPOTIFY_API_URL, spotifyApiRedirect as string)
        },
      },
      {
        test: ({ url }: RequestDetails) => spotifyAccountsRedirect && url.startsWith(ACTUAL_SPOTIFY_ACCOUNTS_URL),
        url: ({ url }: RequestDetails) => {
          return url.replace(ACTUAL_SPOTIFY_ACCOUNTS_URL, spotifyAccountsRedirect as string)
        },
      },
    ],
    mocks: [
      {
        test: ({ pathname }: RequestDetails) => spotifyMock && pathname === '/v1/search/',
        getResponse: () => ({
          body: spotifySearchMock,
          options: {
            headers: {
              'content-type': 'application/json',
            },
          },
        }),
      },
      {
        // Creating a playlist, for enabling a cart's Spotify sync.
        test: ({ pathname, request }: RequestDetails) => spotifyMock && request.method === 'POST' && pathname === '/v1/me/playlists',
        getResponse: () => ({
          body: {
            id: 'fomoplayerMockPlaylist',
            external_urls: { spotify: 'https://open.spotify.com/playlist/fomoplayerMockPlaylist' },
            snapshot_id: 'fomoplayerMockSnapshot',
          },
          options: {
            status: 201,
            headers: {
              'content-type': 'application/json',
            },
          },
        }),
      },
      {
        test: ({ pathname }: RequestDetails) => spotifyMock && pathname === '/api/token',
        getResponse: () => ({
          body: spotifyTokenMock,
          options: {
            headers: {
              'content-type': 'application/json',
            },
          },
        }),
      },
    ],
    name: 'Spotify',
    regex: SpotifyUrlRegex,
  })
}
