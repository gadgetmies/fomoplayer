/**
 * Bandcamp stream URLs are stored on each preview (store__track_preview_url_ephemeral), so playing a Bandcamp track
 * does not look its release up at Bandcamp every time. The watch job stores them with the tracks it adds. A stored URL is replaced when it is older than the refresh age or when the player could not play it;
 * the lookup replaces the URLs of every track of the release, as they were issued together.
 */
import assert = require('assert')
import { test, type TestContext } from 'cascade-test'
import sql from 'sql-template-strings'

import { initDb, pg } from '../../lib/db'
import bandcampApi = require('../../../routes/stores/bandcamp/bandcamp-api')
import { storeStreamUrls, getStreamUrl } from '../../../routes/stores/bandcamp/stream-urls'
import { getPreviewDetails } from '../../../routes/stores/bandcamp/logic'
import { bandcampReleasesTransform } from 'fomoplayer_browser_extension/src/js/transforms/bandcamp'
import { addBandcampTracks } from '../../lib/tracks'
import { resolveTestUserId } from '../../lib/test-user'

const BANDCAMP_STORE_ID = 2
const RELEASE_URL = 'https://stream-urls.bandcamp.com/album/one'
const redirect = (trackId: string | number, n = 1) =>
  `https://bandcamp.com/stream_redirect?enc=mp3-128&track_id=${trackId}&ts=${n}&t=sig${n}`

const created: { previews: number[]; tracks: number[]; releases: number[] } = { previews: [], tracks: [], releases: [] }
let counter = 0

const insertTrack = async (releaseId: number) => {
  counter++
  const storeTrackId = String(800000 + counter)
  const [{ track_id }] = await pg.queryRowsAsync<{ track_id: number }>(
    sql`INSERT INTO track (track_title) VALUES (${`Stream track ${counter}`}) RETURNING track_id`,
  )
  created.tracks.push(track_id)
  const [{ store__track_id }] = await pg.queryRowsAsync<{ store__track_id: number }>(
    sql`INSERT INTO store__track (track_id, store_id, store__track_store_id, store__track_url)
        VALUES (${track_id}, ${BANDCAMP_STORE_ID}, ${storeTrackId}, ${`https://example.com/stream/${counter}`})
        RETURNING store__track_id`,
  )
  const [{ id }] = await pg.queryRowsAsync<{ id: number }>(
    sql`INSERT INTO store__track_preview (store__track_id, store__track_preview_format)
        VALUES (${store__track_id}, 'mp3') RETURNING store__track_preview_id AS id`,
  )
  created.previews.push(id)
  await pg.queryAsync(sql`INSERT INTO release__track (release_id, track_id) VALUES (${releaseId}, ${track_id})`)
  return { previewId: id, storeTrackId }
}

// Only the part of a release the stream URLs read
const releaseOf = (tracks: { storeTrackId: string }[], n = 1) =>
  ({
    trackinfo: tracks.map(({ storeTrackId }) => ({
      track_id: Number(storeTrackId),
      file: { 'mp3-128': redirect(storeTrackId, n) },
    })),
  }) as unknown as Awaited<ReturnType<typeof bandcampApi.fetchRelease>>

const storedUrl = async (previewId: number) =>
  (
    await pg.queryRowsAsync<{ url: string | null }>(
      sql`SELECT store__track_preview_url_ephemeral AS url FROM store__track_preview
          WHERE store__track_preview_id = ${previewId}`,
    )
  )[0]?.url

// A fake release fetch returning the next issue of the release's URLs, recording how it was asked.
const fakeFetchRelease = (tracks: { storeTrackId: string }[]) => {
  const calls: { url: string; priority?: boolean }[] = []
  const fetchRelease: typeof bandcampApi.fetchRelease = async (url, options) => {
    calls.push({ url, ...options })
    return releaseOf(tracks, calls.length + 1)
  }
  return { calls, fetchRelease }
}

test({
  setup: async () => {
    await initDb()
    const [{ release_id }] = await pg.queryRowsAsync<{ release_id: number }>(
      sql`INSERT INTO release (release_name) VALUES ('Stream URL release') RETURNING release_id`,
    )
    created.releases.push(release_id)
    await pg.queryAsync(
      sql`INSERT INTO store__release (release_id, store_id, store__release_store_id, store__release_url)
          VALUES (${release_id}, ${BANDCAMP_STORE_ID}, 'stream-urls-1', ${RELEASE_URL})`,
    )
    const first = await insertTrack(release_id)
    const second = await insertTrack(release_id)
    return { first, second, tracks: [first, second] }
  },

  teardown: async () => {
    const { previews, tracks, releases } = created
    await pg.queryAsync(sql`DELETE FROM store__track_preview WHERE store__track_preview_id = ANY (${previews})`)
    await pg.queryAsync(sql`DELETE FROM release__track WHERE release_id = ANY (${releases})`)
    await pg.queryAsync(sql`DELETE FROM store__release WHERE release_id = ANY (${releases})`)
    await pg.queryAsync(sql`DELETE FROM release WHERE release_id = ANY (${releases})`)
    await pg.queryAsync(sql`DELETE FROM store__track WHERE track_id = ANY (${tracks})`)
    await pg.queryAsync(sql`DELETE FROM track WHERE track_id = ANY (${tracks})`)
  },

  'storing a release stores the URL of each of its previews': async ({ first, second, tracks }: TestContext = {}) => {
    assert.strictEqual(await storeStreamUrls(releaseOf(tracks)), 2)
    assert.strictEqual(await storedUrl(first.previewId), redirect(first.storeTrackId))
    assert.strictEqual(await storedUrl(second.previewId), redirect(second.storeTrackId))
  },

  'CDN URLs from a scraped page are not stored': async ({ first }: TestContext = {}) => {
    const cdn = 'https://t4.bcbits.com/stream/abc/mp3-128/1?p=0&ts=1&t=x&token=1_x'
    const stored = await storeStreamUrls({
      trackinfo: [{ track_id: Number(first.storeTrackId), file: { 'mp3-128': cdn } }],
    } as never)
    assert.strictEqual(stored, 0)
    assert.strictEqual(await storedUrl(first.previewId), redirect(first.storeTrackId))
  },

  'a stored URL is served without asking Bandcamp': async ({ first, tracks }: TestContext = {}) => {
    const { calls, fetchRelease } = fakeFetchRelease(tracks)
    const url = await getStreamUrl(
      { previewId: first.previewId, storeTrackId: first.storeTrackId, releaseUrl: RELEASE_URL },
      { fetchRelease },
    )
    assert.strictEqual(url, redirect(first.storeTrackId))
    assert.deepStrictEqual(calls, [])
  },

  'a refresh looks the release up and replaces the URLs of all its tracks': async ({
    first,
    second,
    tracks,
  }: TestContext = {}) => {
    const { calls, fetchRelease } = fakeFetchRelease(tracks)
    const url = await getStreamUrl(
      { previewId: first.previewId, storeTrackId: first.storeTrackId, releaseUrl: RELEASE_URL },
      { refresh: true, priority: true, fetchRelease },
    )
    assert.deepStrictEqual(calls, [{ url: RELEASE_URL, priority: true }])
    assert.strictEqual(url, redirect(first.storeTrackId, 2))
    assert.strictEqual(await storedUrl(second.previewId), redirect(second.storeTrackId, 2))
  },

  'a URL older than the refresh age is looked up again': async ({ second, tracks }: TestContext = {}) => {
    const ageDays = bandcampApi.static.streamUrlRefreshAgeMs / (24 * 60 * 60 * 1000)
    assert.strictEqual(ageDays, 13, 'the refresh age defaults to 13 days')
    await pg.queryAsync(
      sql`UPDATE store__track_preview
          SET store__track_preview_url_ephemeral_fetched_at = NOW() - INTERVAL '14 days'
          WHERE store__track_preview_id = ${second.previewId}`,
    )
    const { calls, fetchRelease } = fakeFetchRelease(tracks)
    const url = await getStreamUrl(
      { previewId: second.previewId, storeTrackId: second.storeTrackId, releaseUrl: RELEASE_URL },
      { fetchRelease },
    )
    assert.strictEqual(calls.length, 1)
    assert.strictEqual(url, redirect(second.storeTrackId, 2))
  },

  'tracks the watch job adds come with their stream URL': async () => {
    const watchedRelease = (n: number) => ({
      url: 'https://stream-urls-watch.bandcamp.com/album/watched',
      id: 777001,
      artist: 'Stream Watch',
      album_release_date: '01 Jan 2024 00:00:00 GMT',
      current: {
        title: 'Watched',
        band_id: 777002,
        release_date: '01 Jan 2024 00:00:00 GMT',
        publish_date: '01 Jan 2024 00:00:00 GMT',
      },
      pageType: 'artist',
      pageName: 'Stream Watch',
      trackinfo: [
        {
          id: 777003,
          track_id: 777003,
          title: 'Watched track',
          duration: 100,
          file: { 'mp3-128': redirect(777003, n) },
        },
      ],
    })
    const userId = await resolveTestUserId()
    const ephemeralRows = () =>
      pg.queryRowsAsync(
        sql`SELECT store__track_preview_id AS id, store__track_preview_url AS url
                 , store__track_preview_url_ephemeral AS ephemeral
            FROM store__track_preview NATURAL JOIN store__track WHERE store__track_store_id = '777003'`,
      )
    try {
      await addBandcampTracks(bandcampReleasesTransform([watchedRelease(1)]), [userId])
      const [added] = await ephemeralRows()
      assert.deepStrictEqual(
        { url: added.url, ephemeral: added.ephemeral },
        { url: null, ephemeral: redirect(777003, 1) },
      )

      await addBandcampTracks(bandcampReleasesTransform([watchedRelease(2)]), [userId])
      const rows = await ephemeralRows()
      assert.strictEqual(rows.length, 1, 'adding the track again keeps one preview')
      assert.strictEqual(rows[0].ephemeral, redirect(777003, 2), 'and stores the newer stream URL')
    } finally {
      const trackIds = (
        await pg.queryRowsAsync<{ track_id: number }>(
          sql`SELECT track_id FROM store__track WHERE store__track_store_id = '777003'`,
        )
      ).map(({ track_id }: { track_id: number }) => track_id)
      created.tracks.push(...trackIds)
      await pg.queryAsync(
        sql`DELETE FROM store__track_preview WHERE store__track_id IN
              (SELECT store__track_id FROM store__track WHERE store__track_store_id = '777003')`,
      )
    }
  },

  'the transform leaves short-lived CDN URLs out': () => {
    const [track] = bandcampReleasesTransform([
      {
        url: 'https://cdn.bandcamp.com/album/x',
        id: 1,
        artist: 'A',
        album_release_date: '01 Jan 2024 00:00:00 GMT',
        current: {
          title: 'X',
          band_id: 2,
          release_date: '01 Jan 2024 00:00:00 GMT',
          publish_date: '01 Jan 2024 00:00:00 GMT',
        },
        pageType: 'artist',
        pageName: 'A',
        trackinfo: [
          {
            id: 3,
            track_id: 3,
            title: 'T',
            duration: 1,
            file: { 'mp3-128': 'https://t4.bcbits.com/stream/a/mp3-128/3?ts=1' },
          },
        ],
      },
    ])
    assert.deepStrictEqual(track.previews, [{ format: 'mp3', start_ms: 0, end_ms: 1000 }])
  },

  'the player': {
    setup: async (context: TestContext = {}) => {
      const fake = fakeFetchRelease(context.tracks)
      const original = bandcampApi.fetchRelease
      bandcampApi.fetchRelease = fake.fetchRelease
      return { ...context, fake, original }
    },
    teardown: async ({ original }: TestContext = {}) => {
      bandcampApi.fetchRelease = original
    },

    'gets the stored URL': async ({ first, fake }: TestContext = {}) => {
      const { url } = await getPreviewDetails(first.previewId)
      assert.strictEqual(url, redirect(first.storeTrackId, 2))
      assert.deepStrictEqual(fake.calls, [])
    },

    'asking to refresh looks the release up ahead of the queue': async ({ first, fake }: TestContext = {}) => {
      const { url } = await getPreviewDetails(first.previewId, { refresh: true })
      assert.deepStrictEqual(fake.calls, [{ url: RELEASE_URL, priority: true }])
      assert.strictEqual(url, redirect(first.storeTrackId, 2))
    },

    'a prefetch for the next track waits in the queue': async ({ second, fake }: TestContext = {}) => {
      await pg.queryAsync(
        sql`UPDATE store__track_preview SET store__track_preview_url_ephemeral = NULL
            WHERE store__track_preview_id = ${second.previewId}`,
      )
      await getPreviewDetails(second.previewId, { prefetch: true })
      assert.deepStrictEqual(fake.calls.at(-1), { url: RELEASE_URL, priority: false })
    },
  },
})
