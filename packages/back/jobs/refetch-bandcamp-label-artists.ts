import shared = require('fomoplayer_shared')
const logger = shared.logger(__filename)
import { fetchLabelReleaseTracks, fetchArtistReleaseTracks } from '../routes/stores/bandcamp/logic'
import { getPendingRefetches, queryLabelBandcampReleaseUrls, queryArtistBandcampReleaseUrls, markLabelArtistRefetchStarted, setLabelArtistRefetchProgress, markLabelArtistRefetchDone, markLabelArtistRefetchError, reattributeTracksArtists } from '../routes/stores/bandcamp/db'

// Drain the Bandcamp re-attribution queue. For each queued entity, re-fetch its
// Bandcamp releases (labels as label pages, artists as artist pages) and
// re-attribute every track to its real artists. Processing is resumable per
// release so a Bandcamp rate limit just pauses the work until the next run.
export = async () => {
  const pending = await getPendingRefetches()
  let entitiesCompleted = 0
  let tracksUpdated = 0

  for (const { id, labelId, artistId, name, type, releasesDone } of pending) {
    const isLabel = type === 'label'

    let urls: string[]
    try {
      urls = isLabel ? await queryLabelBandcampReleaseUrls(labelId as number) : await queryArtistBandcampReleaseUrls(artistId as number)
    } catch (e) {
      await markLabelArtistRefetchError(id, (e as Error).message)
      logger.error(`Failed to list Bandcamp releases for ${type} ${labelId || artistId}`, e)
      continue
    }

    await markLabelArtistRefetchStarted(id, urls.length)

    let done = releasesDone || 0
    try {
      for (let i = done; i < urls.length; i++) {
        try {
          const tracks = isLabel
            ? await fetchLabelReleaseTracks(urls[i], name)
            : await fetchArtistReleaseTracks(urls[i], name)
          tracksUpdated += await reattributeTracksArtists(tracks, isLabel ? labelId : null)
        } catch (e) {
          if ((e as { isRateLimit?: boolean }).isRateLimit) throw e
          logger.warn(`Skipping release ${urls[i]} for ${type} ${labelId || artistId}: ${(e as Error).message}`)
        }
        done = i + 1
        await setLabelArtistRefetchProgress(id, done)
      }
      await markLabelArtistRefetchDone(id)
      entitiesCompleted++
    } catch (e) {
      if ((e as { isRateLimit?: boolean }).isRateLimit) {
        logger.warn(
          `Rate limited while re-fetching ${type} ${labelId || artistId}; will resume next run (${done}/${urls.length} releases done)`,
        )
        return { success: true, result: { entitiesCompleted, tracksUpdated, note: 'rate limited, will resume' } }
      }
      await markLabelArtistRefetchError(id, (e as Error).message)
      logger.error(`Failed to re-attribute artists for ${type} ${labelId || artistId}`, e)
    }
  }

  return { success: true, result: { entitiesCompleted, tracksUpdated } }
}
