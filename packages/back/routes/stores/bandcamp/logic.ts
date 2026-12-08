import fomoplayerShared = require('fomoplayer_shared')
import * as R from 'ramda'
import BPromise = require('bluebird')
import { bandcampReleasesTransform } from 'fomoplayer_browser_extension/src/js/transforms/bandcamp'
import { queryPreviewDetails } from '../../shared/db/preview'
import { queryStoreId } from '../../shared/db/store'
import { queryAlbumUrl, queryKnownReleaseUrls, searchFollowEntities } from './db'
import { getStreamUrl } from './stream-urls'
import { flagMislabeledByUrl, clearMislabeledByUrl } from '../../shared/db/bandcampMislabeledCache'

import bandcampApi = require('./bandcamp-api')
import type { BandcampRequestError, ReleaseInfo } from './types'

const {
  getReleaseAsync,
  getArtistAsync,
  getLabelAsync,
  getPageDetailsAsync,
  getTagReleasesAsync,
  getSearchResultsAsync,
  static: { getTagsFromUrl, getTagName, getTagUrl, getTagSlug },
} = bandcampApi

const logger = fomoplayerShared.logger(__filename)

// As the watch fetch loads each artist/label page anyway, classify it and keep
// the mislabeled cache in sync — no extra Bandcamp requests. `expected` is the
// entity type we follow it as; if the page is the other type, flag it.
const updateMislabeledFlag = async (expected: 'artist' | 'label', url: string, pageType: string) => {
  try {
    const other = expected === 'artist' ? 'label' : 'artist'
    if (pageType === other) {
      logger.warn(`Followed Bandcamp ${expected} ${url} resolves to a ${other} page, flagging as suspected mislabeled`)
      await flagMislabeledByUrl(expected, url)
    } else {
      await clearMislabeledByUrl(expected, url)
    }
  } catch (e) {
    logger.warn(`Failed to update mislabeled flag for ${expected} ${url}: ${(e as Error).message}`)
  }
}

let storeDbId: number | null = null
export const storeName = 'Bandcamp'
export const storeUrl = 'https://bandcamp.com'

const getStoreDbId = () => {
  if (storeDbId) {
    return BPromise.resolve(storeDbId)
  } else {
    return queryStoreId(storeName).then((store_id: number) => {
      storeDbId = store_id
      return storeDbId
    })
  }
}

// The stream URL of a Bandcamp preview for the player. The stored URL is served without asking Bandcamp; with refresh
// (the player could not play the URL it got) the release is looked up again and the URLs of all its tracks are
// replaced. A listener is waiting, so the lookup skips the Bandcamp request queue (but takes its slot); a prefetch of
// the next track does not.
export const getPreviewDetails = async (
  previewId: number | string,
  { refresh = false, prefetch = false }: { refresh?: boolean; prefetch?: boolean } = {},
) => {
  const storeId = await getStoreDbId()
  const details = await queryPreviewDetails(previewId)
  for (const detail of details) {
    const storeTrackId = detail.store_track_id
    const releaseUrl = await queryAlbumUrl(storeId, storeTrackId)
    const url = await getStreamUrl({ previewId, storeTrackId, releaseUrl }, { refresh, priority: !prefetch })
    if (url) {
      return {
        ...details,
        url: url,
      }
    }
  }
  logger.error('Preview url not found for id', { details, previewId })
  throw new Error('Preview url not found for id')
}

export const getArtistDetails = async (url: string) => ({ url, ...(await getArtistAsync(url)) })

export const getArtistName = async (url: string) => {
  const { name } = await getArtistDetails(url)
  return name
}

export const getLabelName = async ({ url }: { url: string }) => {
  const { name } = await getLabelAsync(url)
  return name
}

export const getPlaylistName = ({ url, type }: { url: string; type: string }) => {
  if (type === 'tag') {
    return getTagName(getTagsFromUrl(url))
  }
}

export const getFollowDetails = async ({ id, type, url }: { id: string; type: string; url: string }) => {
  let details: { id: string; name: string | null | undefined; type: string; url: string }
  if (['artist', 'label'].includes(type)) {
    const { name, type: pageType } = await getPageDetailsAsync(url)
    details = { id, name, type: pageType, url }
  } else if (type === 'tag') {
    const name = await getPlaylistName({ url, type })
    details = { id: url, name, type: 'playlist', url }
  } else {
    throw new Error('Regex type not handled in code!')
  }

  return [{ ...details, store: { name: storeName.toLowerCase() } }]
}

// Re-fetch a single release and transform it as if it were seen on a label
// page, so tracks are attributed to their real artists rather than collapsed
// onto the (mis-detected) page artist. Used by the label artist re-fetch job
// after a mislabeled artist is converted into a label.
export const fetchLabelReleaseTracks = async (releaseUrl: string, labelName: string) => {
  const releaseInfo = await getReleaseAsync(releaseUrl)
  releaseInfo.pageType = 'label'
  releaseInfo.pageName = labelName
  return bandcampReleasesTransform([releaseInfo])
}

// Re-fetch a release as an artist page so each track is attributed to the page
// artist (the subdomain) instead of a mis-parsed title prefix. Used to repair
// artists whose tracks were wrongly attributed during normal ingestion.
export const fetchArtistReleaseTracks = async (releaseUrl: string, artistName: string) => {
  const releaseInfo = await getReleaseAsync(releaseUrl)
  releaseInfo.pageType = 'artist'
  releaseInfo.pageName = artistName
  return bandcampReleasesTransform([releaseInfo])
}

const releaseTracksWithFiles = (releaseDetails: ReleaseInfo[]) => {
  const tracks = releaseDetails.reduce<ReleaseInfo['trackinfo']>((acc, { trackinfo }) => acc.concat(trackinfo), [])
  return tracks.filter(({ file }) => file !== null) // @types/ramda has propEq's arguments in the other order
}

// `pageContext` carries the entity type/name detected on the followed page's
// own /music listing (a label or artist landing page). That detection is
// reliable; per-release detection on an individual album page is not, because a
// single album page rarely exposes the label signals (the /artists roster link,
// is_label, or 2+ distinct artist tiles). When a context is supplied we override
// each release's own pageType/pageName with it so every release on a label is
// treated as a label release — otherwise label releases collapse onto a single
// subdomain artist. The tag/discover path passes no context (its releases have
// no single owning page) and keeps per-release detection.
const getTracksFromReleases = async (
  releaseUrls: string[],
  pageContext: { pageType: string; pageName: string | null } | null = null,
) => {
  const errors: unknown[] = []

  const releaseDetails: ReleaseInfo[] = []
  for (const releaseUrl of releaseUrls) {
    logger.debug(`Processing release: ${releaseUrl}`)
    try {
      const releaseInfo = await getReleaseAsync(releaseUrl)
      if (pageContext) {
        releaseInfo.pageType = pageContext.pageType
        releaseInfo.pageName = pageContext.pageName
      }
      releaseDetails.push(releaseInfo)
    } catch (e) {
      // A rate limit stops the whole fetch; it is logged where it starts.
      if ((e as BandcampRequestError).isRateLimit) throw e
      const error = [`Failed to fetch release details from ${releaseUrl}`, e] as const
      logger.error(error[0], error[1])
      errors.push(error)
    }
  }

  let transformed: ReturnType<typeof bandcampReleasesTransform> = []
  try {
    transformed = bandcampReleasesTransform(releaseDetails)
    logger.debug(`Found ${transformed.length} tracks for ${releaseUrls.length} releases`)
  } catch (e) {
    logger.error(`Track transformation error`, { releaseUrls, releaseDetails })
    logger.error(e)
    return { errors, tracks: [] }
  }

  const tracksWithFiles = releaseTracksWithFiles(releaseDetails)
  if (
    transformed.length === 0 &&
    releaseDetails.length > 0 &&
    // TODO(types): compares an array with a number, so this is never true; probably meant `.length > 0`
    (releaseDetails.filter((release) => !release.is_prerelease) as unknown as number) > 0 &&
    tracksWithFiles.length > 0
  ) {
    logger.error(`Track transformation failed`, { releaseUrls, releaseDetails, tracksWithFiles })
    return { errors, tracks: [] }
  } else if (transformed.length === 0) {
    logger.warn(`No tracks found for releases`, { releaseUrls, releaseDetails })
  }

  return { errors, tracks: transformed }
}

const filterToUnknownUrls = async (urls: string[] | null | undefined) => {
  if (!urls || urls.length === 0) return { unknownUrls: [], skipped: 0 }
  const storeId = await getStoreDbId()
  const known = await queryKnownReleaseUrls(storeId, urls)
  const unknownUrls = urls.filter((u: string) => !known.has(u))
  return { unknownUrls, skipped: known.size }
}

// Fetch the first listed release of an artist/label page with the same page
// context the watch generators use, ignoring whether it is already stored. Used
// by the integration test, which must see tracks even when every release is known.
export const getPageReleaseTracks = async (url: string, entityType: string) => {
  const { type, name, releaseUrls } = await (entityType === 'label' ? getLabelAsync : getArtistAsync)(url)
  if (releaseUrls.length === 0) {
    return { tracks: [], errors: [`No releases listed on ${url}`] }
  }
  return getTracksFromReleases(releaseUrls.slice(0, 1), { pageType: type, pageName: name })
}

export const getArtistTracks = async function* ({ url }: { url: string }) {
  const { type, name, releaseUrls } = await getArtistAsync(url)
  await updateMislabeledFlag('artist', url, type)
  const { unknownUrls, skipped } = await filterToUnknownUrls(releaseUrls)
  logger.debug(
    `Artist ${url}: ${releaseUrls.length} releases listed, ${skipped} already known (skipped), ${unknownUrls.length} to fetch`,
  )
  // Detect the page's true type once, here on its /music listing, and apply it
  // to every release: a page that is really a label must not credit all its
  // releases to the subdomain.
  const pageContext = { pageType: type, pageName: name }
  yield { tracks: [], errors: [], skipped, totalReleases: releaseUrls.length }
  for (const releaseUrl of unknownUrls) {
    try {
      yield await getTracksFromReleases([releaseUrl], pageContext)
    } catch (e) {
      // Rate limits propagate so the caller does not mark the page updated.
      if ((e as BandcampRequestError).isRateLimit) throw e
      logger.error('Error getting artist tracks from release', e)
      yield { tracks: [], errors: [e] }
    }
  }
}

export const getLabelTracks = async function* ({ url }: { url: string }) {
  const { type, name, releaseUrls } = await getLabelAsync(url)
  await updateMislabeledFlag('label', url, type)
  const { unknownUrls, skipped } = await filterToUnknownUrls(releaseUrls)
  logger.debug(
    `Label ${url}: ${releaseUrls.length} releases listed, ${skipped} already known (skipped), ${unknownUrls.length} to fetch`,
  )
  // Detect the page's true type once, here on its /music listing, and apply it
  // to every release so a label's releases are attributed to their real
  // artists by name instead of all collapsing onto the label subdomain.
  const pageContext = { pageType: type, pageName: name }
  yield { tracks: [], errors: [], skipped, totalReleases: releaseUrls.length }
  for (const releaseUrl of unknownUrls) {
    try {
      yield await getTracksFromReleases([releaseUrl], pageContext)
    } catch (e) {
      // Rate limits propagate so the caller does not mark the page updated.
      if ((e as BandcampRequestError).isRateLimit) throw e
      logger.error('Error getting label tracks from release', e)
      yield { tracks: [], errors: [e] }
    }
  }
}

export const getPlaylistTracks = async function* ({ playlistStoreId, type }: { playlistStoreId: string; type: string }) {
  if (type !== 'tag') {
    throw new Error(`Unsupported playlist type: '${type}' (supported: 'tag')`)
  }
  const { releaseUrls } = await getTagReleasesAsync(getTagsFromUrl(playlistStoreId))
  const uniqueReleaseUrls = R.uniq(releaseUrls)
  logger.debug(`Found ${uniqueReleaseUrls.length} releases for tag ${playlistStoreId}`)
  for (const releaseUrl of uniqueReleaseUrls) {
    try {
      yield await getTracksFromReleases([releaseUrl])
    } catch (e) {
      // Rate limits propagate so the caller stops and does not mark the
      // playlist updated; they are logged where they start.
      if ((e as BandcampRequestError).isRateLimit) throw e
      yield { tracks: [], errors: [e] }
    }
  }
}

// Bandcamp's discover pages are tag playlists, so every search can offer the
// "Music tagged with <term>" playlist for the query in addition to the matching
// artists/labels.
const tagPlaylistResult = (query: string) => {
  const slug = getTagSlug(query)
  if (!slug) return []
  const url = getTagUrl({ genre: slug })
  return [
    { type: 'playlist', id: url, name: getTagName(getTagsFromUrl(url)), url, store: { name: storeName.toLowerCase() } },
  ]
}

// Follow search merges what the database already knows (artists/labels/
// playlists, typed correctly) with Bandcamp's own autocomplete. `type`
// (artist | label | playlist) lets the caller fetch a single category so
// results can stream as each request completes; omitting it returns everything.
// The DB entry wins on conflicts so re-typed entities (e.g. a label that
// Bandcamp still reports as an artist) land in the right group; store-only hits
// are kept as-is so newly discovered pages still show up. Playlists are the
// local tag result, so that category needs no remote request.
interface SearchResult {
  type: string
  url: string
  id: string | number
  name: string
  img?: string | null
  store: { name: string }
}

export const search = async (query: string, type?: string) => {
  if (type === 'playlist') return tagPlaylistResult(query)
  const store = { name: storeName.toLowerCase() }
  const [storeResults, dbEntities] = await Promise.all([
    getSearchResultsAsync(query).catch((e: Error) => {
      logger.warn(`Bandcamp store search failed for "${query}": ${e.message}`)
      return []
    }),
    searchFollowEntities(query),
  ])

  const byUrl = new Map<string, SearchResult>()
  for (const { type: entityType, url, id, name } of dbEntities) {
    byUrl.set(url, { type: entityType, url, id, name, img: null, store })
  }
  for (const item of storeResults) {
    const existing = byUrl.get(item.url)
    if (existing) {
      if (existing.img == null) existing.img = item.img
    } else {
      byUrl.set(item.url, { ...item, store })
    }
  }
  const merged = [...byUrl.values()]
  return type ? merged.filter((result) => result.type === type) : [...merged, ...tagPlaylistResult(query)]
}
