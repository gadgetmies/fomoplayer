import assert = require('assert')
import { test, type TestContext } from 'cascade-test'
import sql from 'sql-template-strings'
import { initDb, pg } from '../../lib/db'
import { addNewBeatportTracksToDb } from '../../lib/tracks'
import { resolveTestUserId } from '../../lib/test-user'
import { updateTrackDetails } from '../../../jobs/track_details'
import trackFixture = require('../../fixtures/noisia_block_control_beatport.json')

const rawTrack = trackFixture.pageProps.dehydratedState.queries[0].state.data

const queryTrackId = async () =>
  (
    await pg.queryRowsAsync(
      sql`SELECT track_id AS "trackId" FROM store__track WHERE store__track_store_id = ${String(rawTrack.id)}`,
    )
  )[0].trackId

const queryDetailsTitle = async (trackId: number) =>
  (await pg.queryRowsAsync<{ title: string }>(sql`SELECT track_details->>'title' AS title FROM track_details WHERE track_id = ${trackId}`))[0]
    ?.title

test({
  setup: async () => {
    await initDb()
    const userId = await resolveTestUserId()
    await addNewBeatportTracksToDb(trackFixture, false, [userId])
    const trackId = await queryTrackId()
    // Tracks stored before track_details existed never got a row
    await pg.queryAsync(sql`DELETE FROM track_details WHERE track_id = ${trackId}`)
    // A track the details function cannot build a row for (no store track, preview or author)
    const [{ orphanTrackId }] = await pg.queryRowsAsync(
      sql`INSERT INTO track (track_title) VALUES ('Orphan') RETURNING track_id AS "orphanTrackId"`,
    )
    return { trackId, orphanTrackId }
  },

  'creates the missing track_details row': async ({ trackId }: TestContext = {}) => {
    assert.strictEqual(await queryDetailsTitle(trackId), undefined)
    await updateTrackDetails()
    assert.strictEqual(await queryDetailsTitle(trackId), rawTrack.name)
  },

  'skips tracks the details function cannot build': async ({ orphanTrackId }: TestContext = {}) => {
    await updateTrackDetails()
    assert.strictEqual(await queryDetailsTitle(orphanTrackId), undefined)
  },

  'still refreshes stale rows': async ({ trackId }: TestContext = {}) => {
    await pg.queryAsync(sql`
UPDATE track_details
SET track_details = '{"title": "stale"}', track_details_updated = NOW() - INTERVAL '8 days'
WHERE track_id = ${trackId}`)
    await updateTrackDetails()
    assert.strictEqual(await queryDetailsTitle(trackId), rawTrack.name)
  },

  teardown: async () => {
    await initDb()
  },
})
