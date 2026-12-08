// The interceptors are installed before the modules below load, as they always were: `import x = require()`
// runs in place, while `import { x } from` would be hoisted above the install.
import shared = require('fomoplayer_shared')
const spotifyInterceptor = shared.interceptors.spotify.init()
import { test, type SkipFunction } from 'cascade-test'

import spotifyModule = require('../../../../routes/shared/spotify')
const { spotifyApi, refreshToken } = spotifyModule
import assert = require('assert')

import spotifySearchMock = require('fomoplayer_shared/interceptors/fixtures/spotify-search.json')

test({
  setup: async () => {
    await refreshToken()
    spotifyInterceptor.clearMockedRequests()
  },
  // TODO(types): cascade-test only skips a suite when `skip` returns `{ reason, until }`; the string returned here is
  // ignored, so this suite is never skipped.
  skip: (() =>
    process.env.SPOTIFY_API_REDIRECT !== '' ||
    process.env.SPOTIFY_ACCOUNTS_REDIRECT !== '' ||
    process.env.SPOTIFY_CLIENT_ID !== '' ||
    process.env.SPOTIFY_CLIENT_SECRET !== ''
      ? 'Spotify redirects or credentials set'
      : undefined) as unknown as SkipFunction,
  'requests are intercepted': async () => {
    assert.equal(spotifyInterceptor.getMockedRequests().length, 0)
    const res = await spotifyApi.search('noisia', ['track', 'artist', 'album'], { limit: 10 })
    assert.equal(res.statusCode, 200)
    assert.equal(res.headers['content-type'], 'application/json')
    assert.equal(spotifyInterceptor.getMockedRequests().length, 1)
    assert.notEqual(
      spotifyInterceptor.getMockedRequests().find(({ url }) => new URL(url).pathname === '/v1/search/'),
      undefined,
    )
    assert.deepEqual(res.body, spotifySearchMock)
  },
  teardown: spotifyInterceptor.dispose
})
