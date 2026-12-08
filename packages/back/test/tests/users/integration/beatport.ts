// The interceptors are installed before the modules below load, as they always were: `import x = require()`
// runs in place, while `import { x } from` would be hoisted above the install.
import shared = require('fomoplayer_shared')
const spotifyInterceptor = shared.interceptors.spotify.init() // required because of spotify client initialisation
const beatportInterceptor = shared.interceptors.beatport.init()
import { test, type SkipFunction } from 'cascade-test'
import beatportLogic = require('../../../../routes/stores/beatport/logic')
import beatportSearch = require('../../../fixtures/beatport-search.json')
import assert = require('assert')

const mockedPaths = () => beatportInterceptor.getMockedRequests().map(({ url }) => new URL(url).pathname)

test({
  setup: () => {
    beatportInterceptor.clearMockedRequests()
  },
  // TODO(types): cascade-test only skips a suite when `skip` returns `{ reason, until }`; the string returned here is
  // ignored, so this suite is never skipped.
  skip: (() =>
    process.env.BEATPORT_API_REDIRECT === '' && !process.env.BEATPORT_API_MOCK
      ? 'Beatport redirects set or mocks not set'
      : undefined) as unknown as SkipFunction,
  'requests are intercepted': async () => {
    beatportInterceptor.clearMockedRequests()
    const res = await beatportLogic.search('noisia')
    const requestedPaths = mockedPaths()
    assert.deepEqual([...requestedPaths].sort(), ['/v4/catalog/search/'])
    assert.deepEqual(res, beatportSearch)
  },
  'artist search only hits the blended search endpoint': async () => {
    beatportInterceptor.clearMockedRequests()
    const res = await beatportLogic.search('noisia', 'artist')
    const requestedPaths = mockedPaths()
    assert.deepEqual(requestedPaths, ['/v4/catalog/search/'])
    assert.deepEqual(
      res,
      beatportSearch.filter(({ type }) => type === 'artist'),
    )
  },
  'label search only hits the blended search endpoint': async () => {
    beatportInterceptor.clearMockedRequests()
    const res = await beatportLogic.search('noisia', 'label')
    const requestedPaths = mockedPaths()
    assert.deepEqual(requestedPaths, ['/v4/catalog/search/'])
    assert.deepEqual(
      res,
      beatportSearch.filter(({ type }) => type === 'label'),
    )
  },
  'playlist search returns genre top-100 lists from the local cache without hitting the API': async () => {
    beatportInterceptor.clearMockedRequests()
    const res = await beatportLogic.search('techno', 'playlist')
    assert.deepEqual(mockedPaths(), [])
    assert.ok(res.length > 0, 'expected at least one genre top-100 result for "techno"')
    assert.ok(
      res.every(({ type, url }) => type === 'playlist' && /\/genre\/[^/]+\/\d+\/top-100$/.test(url)),
      'expected every playlist result to be a genre top-100 storefront URL',
    )
  },
  teardown: async () => {
    spotifyInterceptor.dispose()
    beatportInterceptor.dispose()
  },
})
