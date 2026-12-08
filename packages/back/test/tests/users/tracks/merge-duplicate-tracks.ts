// The interceptors are installed before the modules below load, as they always were: `import x = require()`
// runs in place, while `import { x } from` would be hoisted above the install.
import shared = require('fomoplayer_shared')
const spotifyInterceptor = shared.interceptors.spotify.init()
import L = require('partial.lenses')
import * as R from 'ramda'
import dbModule = require('../../../lib/db')
const { initDb, pg } = dbModule
import assert = require('assert')
import { test } from 'cascade-test'
import tracksModule = require('../../../lib/tracks')
const { setupBeatportTracks, teardownTracks } = tracksModule
import testUserModule = require('../../../lib/test-user')
const { resolveTestUserId } = testUserModule
import track = require('../../../fixtures/noisia_concussion_beatport.json')
import repl = require('repl')
const setMixName = (version: string) => L.modify(L.query('mix_name'), R.always(version))
const incrementTrackId = L.modify(L.query(['data', 'id']), R.inc)
const incrementReleaseId = L.modify(L.query(['release', 'id']), R.inc)
const replaceISRC = (isrc: string) => L.modify(L.query('isrc'), R.always(isrc))
const replaceCatalogNumber = (catalogNumber: string) => L.modify(L.query('catalog_number'), R.always(catalogNumber))
const appendReleaseName = (str: string) => L.modify([L.query('release'), 'name'], (n: string) => n + str)
const trackWithSameISRC = R.pipe(incrementTrackId, incrementReleaseId, replaceCatalogNumber('VSN004'))(track)
const remixedTrack = R.pipe(
  incrementTrackId,
  incrementReleaseId,
  L.modify(
    L.query('remixers'),
    R.always([
      {
        id: 386795,
        name: 'Sigrah',
        slug: 'sigrah',
      },
    ]),
  ),
  setMixName('Remix'),
  replaceISRC('NLCK40700054'),
  appendReleaseName(' Remix'),
  replaceCatalogNumber('VSN002'),
)(track)

const editOfRemixedTrack = R.pipe(
  incrementTrackId,
  incrementReleaseId,
  setMixName('Edit'),
  replaceISRC('NLCK40700055'),
  appendReleaseName(' Edit'),
  replaceCatalogNumber('VSN003'),
)(remixedTrack)

let count = 1
test({
  setup: async () => {
    await initDb()
    return { userId: await resolveTestUserId() }
  },
  'when duplicate tracks are added': {
    setup: async ({ userId }) => setupBeatportTracks([{ tracks: track }, { tracks: trackWithSameISRC }], false, [userId]),
    'only one track is added to db': async () => {
      const [{ trackCount }] = await pg.queryRowsAsync('select count(*) :: INT as "trackCount" from track')
      assert.strictEqual(trackCount, 1)
    },
    teardown: teardownTracks,
  },
  'when remixed track is added': {
    setup: async ({ userId }) => setupBeatportTracks([{ tracks: track }, { tracks: remixedTrack }], false, [userId]),
    'both tracks are added to db': async () => {
      const [{ trackCount }] = await pg.queryRowsAsync('select count(*) :: INT as "trackCount" from track')
      assert.strictEqual(trackCount, 2)
    },
    teardown: teardownTracks,
  },
  'when an edit of remixed track is added': {
    setup: async ({ userId }) => setupBeatportTracks([{ tracks: remixedTrack }, { tracks: editOfRemixedTrack }], false, [userId]),
    'both tracks are added to db': async () => {
      const [{ trackCount }] = await pg.queryRowsAsync('select count(*) :: INT as "trackCount" from track')
      assert.strictEqual(trackCount, 2)
    },
    teardown: teardownTracks,
  },
  teardown: async () => {
    spotifyInterceptor.dispose()
  }
})
