import { getArtistTracks, getLabelTracks, getPlaylistTracks, storeName } from '../../routes/stores/beatport/logic'
import shared = require('fomoplayer_shared')
const logger = shared.logger(__filename)
import sql from 'sql-template-strings'
const pg = shared.db.pg

// `track_number` is not checked: the v4 list endpoints (artist, label, top-100)
// omit a track's position on its release; only the single-track route has it.
const requiredTrackProperties = [
  'title',
  'id',
  'url',
  'artists',
  'genres',
  'duration_ms',
  'release',
  'released',
  'published',
  'previews',
  'label',
  'waveform',
  'key',
  'bpm',
  'isrc',
  'store_details',
]

// Errors are stored in job_run_result as JSON, where an Error serialises to {}.
const describeError = (e: unknown): string => (e as Error | undefined)?.toString?.() ?? String(e)

async function getArtistDetails() {
  const [details] = await pg.queryRowsAsync<{ artistStoreId: string; url: string }>(sql`
    -- Beatport integration test job get artist store id
    SELECT store__artist_store_id AS "artistStoreId", store__artist_url AS url
    FROM
      store__artist
      NATURAL JOIN artist
      NATURAL JOIN store
    WHERE artist_name = 'Noisia'
      AND store_name = ${storeName}
  `)
  return details
}

async function getLabelDetails() {
  const [details] = await pg.queryRowsAsync<{ labelStoreId: string; url: string }>(sql`
    -- Beatport integration test job get artist store id
    SELECT store__label_store_id AS "labelStoreId", store__label_url AS url
    FROM
      store__label
      NATURAL JOIN label
      NATURAL JOIN store
    WHERE label_name = 'Vision Recordings'
      AND store_name = ${storeName}
  `)
  return details
}

export = async () => {
  const artistDetails = await getArtistDetails()
  const labelDetails = await getLabelDetails()

  const bpTop100 = 'https://www.beatport.com/top-100'
  const bpGenreTop100 = 'https://www.beatport.com/genre/uk-garage-bassline/86/top-100'
  // The store logic generators are still JavaScript, so `details` is any.
  const detailsAndFunctions: [
    { url: string; playlistStoreId?: string },
    (details: any) => AsyncGenerator<{ tracks: any[]; errors: unknown[] }, void, unknown>,
  ][] = [
    [artistDetails, getArtistTracks],
    [labelDetails, getLabelTracks],
    [{ playlistStoreId: bpTop100, url: bpTop100 }, getPlaylistTracks],
    [{ playlistStoreId: bpGenreTop100, url: bpGenreTop100 }, getPlaylistTracks],
  ]

  const combinedErrors: string[] = []
  for (const [details, fn] of detailsAndFunctions) {
    try {
      const generator = fn(details)
      for await (const { tracks, errors } of generator) {
        if (errors.length > 0) {
          logger.error(`Errors in fetching tracks for (${details.url}): ${JSON.stringify(errors)}`)
          combinedErrors.push(...errors.map(describeError))
        }

        if (tracks.length === 0) {
          const error = `No tracks fetched for (${details.url})`
          logger.error(error)
          combinedErrors.push(error)
          continue
        }

        const missingTrackProperties = requiredTrackProperties.filter(
          (prop) => !tracks[0].hasOwnProperty(prop) || tracks[0][prop] === null,
        )

        if (missingTrackProperties.length !== 0) {
          const error = `Missing properties in fetched tracks for (${details.url}): ${missingTrackProperties.join(
            ', ',
          )}`
          logger.error(error)
          combinedErrors.push(error)
        }
      }
    } catch (e) {
      logger.error(`Beatport integration test ${fn.name} failed: ${(e as Error).toString().substring(0, 100)}`)
      combinedErrors.push(`Fetching tracks for (${details.url}) failed: ${describeError(e)}`)
    }
  }

  if (combinedErrors.length !== 0) {
    return { result: combinedErrors, success: false }
  }

  return { success: true }
}
