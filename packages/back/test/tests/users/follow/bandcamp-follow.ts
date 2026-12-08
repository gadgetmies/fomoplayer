// The interceptors are installed before the modules below load, as they always were: `import x = require()`
// runs in place, while `import { x } from` would be hoisted above the install.
import shared = require('fomoplayer_shared')
const spotifyInterceptor = shared.interceptors.spotify.init()
const bandcampInterceptor = shared.interceptors.bandcamp.init()

import { waitUntil, TimeoutError } from 'async-wait-until'
import * as R from 'ramda'

import dbModule = require('../../../lib/db')
const { initDb } = dbModule
import assert = require('assert')
import bandcampApi = require('../../../../routes/stores/bandcamp/bandcamp-api')
const {
  static: { resetReleaseIndex },
} = bandcampApi
const dnbPlaylistUrl = 'https://bandcamp.com/discover/electronic?tags=drum-bass'
const dnbDigitalPlaylistUrl = 'https://bandcamp.com/discover/electronic/digital?tags=drum-bass'
const electronicPlaylistUrl = 'https://bandcamp.com/discover/electronic'
const electronicDigitalPlaylistUrl = 'https://bandcamp.com/discover/electronic/digital'
const allDigitalPlaylistUrl = 'https://bandcamp.com/discover/all/digital'
const {
  static: { getTagsFromUrl },
} = bandcampApi
import logicModule = require('../../../../routes/users/logic')
const { addPlaylistFollows } = logicModule
import { test } from 'cascade-test'
const pg = shared.db.pg
import sql from 'sql-template-strings'

const deletePlaylist = async (followDetails: Array<{ playlist: string }>) => {
  assert.equal(followDetails.length, 1)
  const match = followDetails[0].playlist.match(/.*\/(.*)$/)
  const playlistId = match![1]
  assert.ok(Number.isInteger(Number(playlistId)))
  await pg.queryAsync(sql`DELETE FROM playlist WHERE playlist_id = ${playlistId}`)
}

const addFollowTeardown = async (...args: Parameters<typeof deletePlaylist>) => {
  await deletePlaylist(...args)
  bandcampInterceptor.clearMockedRequests()
}

const discoverApiUrl = 'https://bandcamp.com/api/discover/1/discover_web'
// The only release in the mocked discover results (fixtures/bandcamp-discover.json)
const discoveredReleaseUrl = 'https://noisia.bandcamp.com/album/the-resonance-vi'

// The follow fetches the playlist's tracks in the background and marks the
// playlist updated once they are all stored.
const waitUntilPlaylistUpdated = async ({ timeout = 8000 } = {}) => {
  const isUpdated = async () =>
    (await pg.queryRowsAsync(sql`SELECT 1 FROM playlist WHERE playlist_last_update IS NOT NULL`)).length === 1
  try {
    await waitUntil(isUpdated, { timeout, intervalBetweenAttempts: 100 })
  } catch (e) {
    if (e instanceof TimeoutError) {
      throw new Error(
        `Timeout (${timeout}ms) waiting for the playlist tracks to be stored, requests: ${JSON.stringify(
          bandcampInterceptor.getMockedRequests().map(R.prop('url')),
        )}`,
      )
    }
    throw e
  }
}

const assertPlaylistIsAddedCorrectly =
  (url: string, { tags, categoryId }: { tags: string[]; categoryId: number }) =>
  async () => {
    const details = await pg.queryRowsAsync(
      'SELECT playlist_store_id, store_playlist_type_label FROM playlist NATURAL JOIN store_playlist_type',
    )
    assert.deepEqual(details, [
      {
        playlist_store_id: url,
        store_playlist_type_label: 'Tag',
      },
    ])

    await waitUntilPlaylistUpdated()
    const requests = bandcampInterceptor.getMockedRequests()
    // A discovered release is resolved to its item id through its subdomain's
    // /music page, then fetched from the JSON endpoint.
    assert.deepEqual(requests.map(R.prop('url')), [
      discoverApiUrl,
      `${new URL(discoveredReleaseUrl).origin}/music`,
      'https://bandcamp.com/api/mobile/24/tralbum_details',
    ])
    const { tag_norm_names, category_id } = JSON.parse(requests[0].body as string)
    assert.deepEqual({ tag_norm_names, category_id }, { tag_norm_names: tags, category_id: categoryId })
  }

const playlistFollowTest = (url: string, discoverParams: { tags: string[]; categoryId: number }) => ({
  setup: async () => {
    bandcampInterceptor.clearMockedRequests()
    // The release-id index is cached in-process; clear it so every case makes
    // the same requests regardless of order.
    resetReleaseIndex()
    return await addPlaylistFollows([{ url }], 1, undefined)
  },
  'are added correctly': assertPlaylistIsAddedCorrectly(url, discoverParams),
  teardown: addFollowTeardown,
})

test({
  setup: async () => {
    await initDb()
  },
  'playlist urls are parsed correctly': {
    'drum & bass playlist': () => {
      assert.deepEqual(getTagsFromUrl(dnbPlaylistUrl), {
        genre: 'electronic',
        subgenre: 'drum-bass',
        format: undefined,
      })
    },
    'digital drum & bass playlist': () => {
      assert.deepEqual(getTagsFromUrl(dnbDigitalPlaylistUrl), {
        genre: 'electronic',
        subgenre: 'drum-bass',
        format: 'digital',
      })
    },
    'electronic playlist': () => {
      assert.deepEqual(getTagsFromUrl(electronicPlaylistUrl), {
        genre: 'electronic',
        subgenre: undefined,
        format: undefined,
      })
    },
    'digital electronic playlist': () => {
      assert.deepEqual(getTagsFromUrl(electronicDigitalPlaylistUrl), {
        genre: 'electronic',
        format: 'digital',
        subgenre: undefined,
      })
    },
    'digital playlist': () => {
      assert.deepEqual(getTagsFromUrl(allDigitalPlaylistUrl), { format: 'digital', genre: 'all', subgenre: undefined })
    },
  },
  'when a user follows a Bandcamp playlist': {
    'genre follows': playlistFollowTest(electronicPlaylistUrl, { tags: ['electronic'], categoryId: 0 }),
    'subgenre follows': playlistFollowTest(dnbPlaylistUrl, { tags: ['electronic', 'drum-bass'], categoryId: 0 }),
    'subgenre format follows': playlistFollowTest(dnbDigitalPlaylistUrl, {
      tags: ['electronic', 'drum-bass'],
      categoryId: 1,
    }),
    'genre format follows': playlistFollowTest(electronicDigitalPlaylistUrl, { tags: ['electronic'], categoryId: 1 }),
    'format follows': playlistFollowTest(allDigitalPlaylistUrl, { tags: [], categoryId: 1 }),
  },
  teardown: async () => {
    spotifyInterceptor.dispose()
    bandcampInterceptor.dispose()
  },
})
