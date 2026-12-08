// Seeding for the similarity filters demo tests (Unheard only and New artists only). On top of the cart similarity
// demo's tracks and cart (cart-similarity-seed.js), three more tracks in the cart's "B" style, all through the API
// with the browser session so the same code seeds the local backend and the deployed preview:
//   Heard B         marked heard (POST /api/me/tracks/:id), so Unheard only hides it
//   Known B bought  added as purchased (POST /api/me/purchased), which makes its artist a known artist
//   Known B new     a new track by that same artist, so New artists only hides it
// Re-runs are no-ops: tracks are upserted by store id, embeddings upserted and heard set again.

import type { Page } from 'playwright'
import { storeUrl as beatportUrl } from '../../routes/stores/beatport/logic'
import {
  seedCartSimilarityViaApi,
  fetchViaBrowser,
  ensureOk,
  titleOf,
  demoTrack,
  styleVector,
  MODEL,
  TOKEN,
  DEMO_TRACKS,
} from './cart-similarity-seed'

const B_STYLE = 1
const FIRST_INDEX = DEMO_TRACKS.length
const HEARD = { key: 'Heard B', style: B_STYLE, index: FIRST_INDEX }
const KNOWN_BOUGHT = { key: 'Known B bought', style: B_STYLE, index: FIRST_INDEX + 1 }
const KNOWN_NEW = { key: 'Known B new', style: B_STYLE, index: FIRST_INDEX + 2 }
const EXTRA = [HEARD, KNOWN_BOUGHT, KNOWN_NEW]

// The two "Known" tracks share the bought track's artist.
interface Descriptor {
  key: string
  style: number
  index: number
}

const extraTrack = (descriptor: Descriptor) => {
  const track = demoTrack(descriptor, descriptor.index)
  return descriptor.key.startsWith('Known')
    ? { ...track, artists: demoTrack(KNOWN_BOUGHT, KNOWN_BOUGHT.index).artists }
    : track
}

const postTracks = async (page: Page, label: string, path: string, descriptors: Descriptor[]) =>
  ensureOk(
    label,
    await fetchViaBrowser(page, path, {
      method: 'POST',
      // A purchased track needs the date it was bought.
      body: descriptors.map((d: Descriptor) => ({ ...extraTrack(d), purchased: '2026-09-02T12:00:00Z' })),
      headers: { 'x-multi-store-player-store': beatportUrl },
    }),
  )

export const HEARD_TITLE = titleOf(HEARD.key)
export const KNOWN_NEW_TITLE = titleOf(KNOWN_NEW.key)
export const SEED_TITLE = titleOf('Near B1')

export const seedSimilarityFiltersViaApi = async (page: Page) => {
  const { cart, seeded } = await seedCartSimilarityViaApi(page)

  await postTracks(page, 'Seeding the heard and new-artist tracks', '/api/me/tracks', [HEARD, KNOWN_NEW])
  await postTracks(page, 'Seeding the purchased track', '/api/me/purchased', [KNOWN_BOUGHT])

  const search = ensureOk(
    'Finding the filter demo tracks',
    await fetchViaBrowser(page, `/api/tracks?q=${encodeURIComponent(TOKEN)}&limit=100&sort=-released`),
  )
  // any: the track rows of the search response are not typed here.
  const byTitle = new Map<string, any>((search.json?.tracks || []).map((t: { title: string }) => [t.title, t]))
  const extra = EXTRA.map((d) => ({ ...d, track: byTitle.get(titleOf(d.key)) }))
  const missing = extra.filter(({ track }) => !track).map(({ key }) => key)
  if (missing.length > 0) throw new Error(`Filter demo tracks not found after seeding: ${missing.join(', ')}`)

  ensureOk(
    'Uploading the filter demo embeddings',
    await fetchViaBrowser(page, '/api/admin/analyse', {
      method: 'POST',
      body: extra.flatMap(({ track, style, index }) =>
        track.previews.map(({ id }: { id: number }) => ({
          id,
          model: MODEL,
          embeddings: JSON.stringify(styleVector(style, index)),
        })),
      ),
    }),
  )

  const heard = extra.find(({ key }) => key === HEARD.key)!.track
  ensureOk(
    'Marking the heard track heard',
    await fetchViaBrowser(page, `/api/me/tracks/${heard.id}`, { method: 'POST', body: { heard: true } }),
  )

  const seedTrack = seeded.find(({ key }) => key === 'Near B1')!.track
  return { cart, seedTrack }
}
