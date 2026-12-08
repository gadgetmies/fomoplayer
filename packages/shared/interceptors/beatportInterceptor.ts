import * as interceptor from './interceptor'
import { BeatportUrlRegex } from '../integrations/beatport'
import beatportV4Search = require('./fixtures/beatport-v4-search.json')
import beatportV4ArtistNoisia = require('./fixtures/beatport-v4-artist-noisia.json')

const jsonResponse = (body: unknown, status = 200) => ({
  body: JSON.stringify(body),
  options: { status, headers: { 'content-type': 'application/json' } },
})

const jsonMock = (pathname: string, body: unknown) => ({
  test: ({ pathname: requested }: interceptor.RequestDetails) => requested === pathname,
  getResponse: () => jsonResponse(body),
})

// Artists the mock knows, keyed by Beatport artist id. Following an artist looks it up here
// (GET /v4/catalog/artists/{id}/); an unknown id answers 404 like the real API.
const artists: Record<string, unknown> = { [beatportV4ArtistNoisia.id]: beatportV4ArtistNoisia }
const artistPath = /^\/v4\/catalog\/artists\/(\d+)\/$/
const artistTracksPath = /^\/v4\/catalog\/artists\/(\d+)\/tracks\/$/

const artistMock = {
  test: ({ pathname }: interceptor.RequestDetails) => artistPath.test(pathname),
  getResponse: ({ pathname }: interceptor.RequestDetails) => {
    const artist = artists[pathname.match(artistPath)![1]]
    return artist ? jsonResponse(artist) : jsonResponse({ detail: 'Not found.' }, 404)
  },
}

// A new follow fetches the artist's tracks in the background; the mock has none to add.
const artistTracksMock = {
  test: ({ pathname }: interceptor.RequestDetails) => artistTracksPath.test(pathname),
  getResponse: () => jsonResponse({ results: [], next: null, count: 0 }),
}

export const init = () => {
  const beatportRedirect = process.env.BEATPORT_API_REDIRECT
  const useMocks = process.env.BEATPORT_API_MOCK

  return interceptor.init({
    proxies: [
      {
        test: () => !useMocks,
        url: ({ url }) => {
          const u = new URL(url)
          u.host = beatportRedirect as string // undefined when unset, as before
          return u.toString()
        },
      },
    ],
    mocks: [jsonMock('/v4/catalog/search/', beatportV4Search), artistMock, artistTracksMock],
    name: 'Beatport',
    regex: BeatportUrlRegex,
  })
}
