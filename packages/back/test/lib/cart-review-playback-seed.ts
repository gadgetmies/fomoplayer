// Seeding for the cart review playback demo tests. Everything goes through the API with the browser session, so the
// same code seeds the local backend and the deployed preview (which has no DB access), and running it again puts both
// demo carts back to the same state (the preview keeps its data between runs):
//   1. POST /api/me/tracks            six Beatport tracks (upserted by store id), whose previews play a fixture mp3
//   2. POST/PUT/PATCH /api/me/carts   the reviewed cart holding exactly those tracks, newest first in a fixed order,
//                                     and a second cart holding PB2, for the cart menu of PB2's row
//   3. PUT .../review                 PB1 and PB3 accepted, PB4 rejected, the rest to review; review switched off
// The paging cart (seedCartReviewPagingViaApi) holds more than three cart pages (20 rows each), its first two pages all
// decided, so Next has to load more than one page to find a track to review.

import type { Cart } from 'fomoplayer_shared/types'
import type { Page } from 'playwright'
import * as path from 'path'
import { beatportTracksTransform } from '../../../browser-extension/src/js/transforms/beatport'
import { storeUrl as beatportUrl } from '../../routes/stores/beatport/logic'
import { fetchViaBrowser, ensureOk } from './cart-similarity-seed'

const [concussion] = beatportTracksTransform(require('../fixtures/noisia_concussion_beatport.json'))
const { isrc, store_details, ...concussionWithoutIsrc } = concussion

const TOKEN = 'fpcartreviewplayback'
const CART_NAME = 'Cart review playback demo'
const OTHER_CART_NAME = 'Cart review playback other'
const PAGING_CART_NAME = 'Cart review paging demo'
const AUDIO_FIXTURE = path.resolve(__dirname, '../fixtures/sample-waveform-demo.mp3')
const PREVIEW_URL_PATTERN = new RegExp(`/${TOKEN}/[a-z0-9]+\\.mp3$`)

// The reviewed cart's rows, newest first, with their review state.
const DEMO_TRACKS = [
  { key: 'PB1', state: 'accepted' },
  { key: 'PB2', state: null },
  { key: 'PB3', state: 'accepted' },
  { key: 'PB4', state: 'rejected' },
  { key: 'PB5', state: null },
  { key: 'PB6', state: null },
]

// The paging cart's rows, newest first: PG01-PG40 (the first two pages of the All tab) decided, PG41-PG65 to review,
// more than a page of the To review tab.
const PAGING_DECIDED_COUNT = 40
const PAGING_TRACKS = Array.from({ length: 65 }, (_, i) => ({
  key: `PG${String(i + 1).padStart(2, '0')}`,
  state: i < PAGING_DECIDED_COUNT ? (i % 2 ? 'rejected' : 'accepted') : null,
}))

const titleOf = (key: string) => `${TOKEN} ${key}`

// A Beatport track with its own ids, so ingestion does not merge it, and a preview the test serves from a fixture.
// `idBase` keeps the store ids of the demo carts' tracks apart.
const beatportTrack = (key: string, index: number, idBase = 990881100) => {
  const id = String(idBase + index)
  return {
    ...concussionWithoutIsrc,
    id,
    title: titleOf(key),
    url: `https://www.beatport.com/track/${TOKEN}-${key.toLowerCase()}/${id}`,
    released: '2026-09-01',
    published: '2026-09-01',
    previews: [
      { format: 'mp3', url: `https://example.com/${TOKEN}/${key.toLowerCase()}.mp3`, start_ms: 0, end_ms: 20000 },
    ],
    release: {
      ...concussion.release,
      isrc: null,
      id,
      title: `${TOKEN} release ${key}`,
      catalog_number: `FPCRP-${key}`,
      url: `https://www.beatport.com/release/${TOKEN}-${key.toLowerCase()}/${id}`,
    },
    artists: [
      {
        name: `Review Playback Artist ${key}`,
        id: String(idBase + 400 + index),
        url: `https://www.beatport.com/artist/review-playback-${key.toLowerCase()}/${idBase + 400 + index}`,
        role: 'author',
      },
    ],
  }
}

const findOrCreateCart = async (page: Page, carts: Cart[], name: string) =>
  carts.find((cart) => cart.name === name) ||
  ensureOk(
    `Creating the cart ${name}`,
    await fetchViaBrowser(page, '/api/me/carts', { method: 'POST', body: { name } }),
  ).json

const setCartTracks = async (page: Page, cart: Cart, trackIds: number[]) => {
  ensureOk(
    `Setting the tracks of ${cart.name}`,
    await fetchViaBrowser(page, `/api/me/carts/${cart.id}/tracks`, { method: 'PUT', body: trackIds }),
  )
  const now = Date.now()
  ensureOk(
    `Ordering the tracks of ${cart.name}`,
    await fetchViaBrowser(page, `/api/me/carts/${cart.id}/tracks`, {
      method: 'PATCH',
      body: trackIds.map((trackId: number, i: number) => ({
        op: 'add',
        trackId,
        addedAt: new Date(now - (i + 1) * 60000).toISOString(),
      })),
    }),
  )
}

// Serves the demo tracks' previews from the fixture mp3, so they play the same locally and on the preview.
const serveDemoPreviews = (page: Page) =>
  page.route(PREVIEW_URL_PATTERN, (route) =>
    route.fulfill({ status: 200, path: AUDIO_FIXTURE, headers: { 'content-type': 'audio/mpeg' } }),
  )

// Seeds the tracks (`[{ key }]`) and answers their track ids by key.
const seedTracks = async (page: Page, demoTracks: { key: string }[], idBase?: number) => {
  const tracks = demoTracks.map(({ key }: { key: string }, index: number) => beatportTrack(key, index, idBase))
  const { json } = ensureOk(
    'Seeding the demo tracks',
    await fetchViaBrowser(page, '/api/me/tracks?skipOld=false&return=mapping', {
      method: 'POST',
      body: tracks,
      headers: { 'x-multi-store-player-store': beatportUrl },
    }),
  )
  return Object.fromEntries(
    demoTracks.map(({ key }, i: number) => {
      const trackId = json.mapping[tracks[i].id]
      if (!trackId) throw new Error(`Demo track ${key} not found after seeding`)
      return [key, trackId]
    }),
  )
}

// Sets the review state of each track (`[{ key, state }]`) and switches the cart's review off.
const setReviewStates = async (
  page: Page,
  cart: Cart,
  demoTracks: { key: string; state: string | null }[],
  ids: Record<string, number>,
) => {
  for (const { key, state } of demoTracks) {
    ensureOk(
      `Setting the review state of ${key}`,
      await fetchViaBrowser(page, `/api/me/carts/${cart.id}/tracks/${ids[key]}/review`, {
        method: 'PUT',
        body: { state },
      }),
    )
  }
  ensureOk(
    'Switching review off',
    await fetchViaBrowser(page, `/api/me/carts/${cart.id}/review`, { method: 'PUT', body: { enabled: false } }),
  )
}

export const seedCartReviewPlaybackViaApi = async (page: Page) => {
  await serveDemoPreviews(page)
  const ids = await seedTracks(page, DEMO_TRACKS)

  const carts = ensureOk('Listing carts', await fetchViaBrowser(page, '/api/me/carts')).json || []
  const cart = await findOrCreateCart(page, carts, CART_NAME)
  const otherCart = await findOrCreateCart(page, carts, OTHER_CART_NAME)
  await setCartTracks(
    page,
    cart,
    DEMO_TRACKS.map(({ key }) => ids[key]),
  )
  await setCartTracks(page, otherCart, [ids.PB2])
  await setReviewStates(page, cart, DEMO_TRACKS, ids)
  return { cart, otherCart, ids }
}

// The paging cart: more than three pages of tracks, the first two pages of the All tab all decided.
export const seedCartReviewPagingViaApi = async (page: Page) => {
  const ids = await seedTracks(page, PAGING_TRACKS, 990882100)
  const carts = ensureOk('Listing carts', await fetchViaBrowser(page, '/api/me/carts')).json || []
  const cart = await findOrCreateCart(page, carts, PAGING_CART_NAME)
  await setCartTracks(
    page,
    cart,
    PAGING_TRACKS.map(({ key }) => ids[key]),
  )
  await setReviewStates(page, cart, PAGING_TRACKS, ids)
  return { cart, ids }
}

export { CART_NAME, OTHER_CART_NAME, PAGING_CART_NAME, PAGING_TRACKS, titleOf }
