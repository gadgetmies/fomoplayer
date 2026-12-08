import { vi, type Mock } from 'vitest'
import App from './App'
import { requestJSONwithCredentials, requestWithCredentials } from './request-json-with-credentials'
import { browserHistory } from './searchHistory'

// The filters of the two similarity searches: Unheard only and New artists only. A track similarity search (track:~)
// keeps them in the address and searches again when one is toggled; a cart similarity search keeps them in the
// session and sends them with every request, Unheard only on by default. The App is used without rendering; the
// track requests and the browser address are the boundary.

vi.mock('./request-json-with-credentials', () => ({
  requestJSONwithCredentials: vi.fn(),
  requestWithCredentials: vi.fn(),
}))

const CART_UUID = '0b8f5a52-3d1e-4c55-9f3a-1d2e3f4a5b6c'
const similarTerm = { type: 'track', value: 'track:~42', id: 42, similar: true, name: 'Seed' }
const cartTerm = { type: 'cart', value: `cart:~${CART_UUID}`, id: CART_UUID, similar: true, name: 'Picks' }

// The App is driven without rendering, so its state and setState are replaced by hand.
// (any: test double of the App instance)
let app: any
let requests: string[]

const lastRequest = () => new URLSearchParams(requests.at(-1)!.split('?')[1])

beforeEach(() => {
  browserHistory.replace('/tracks/new')
  requests = []
  ;(requestWithCredentials as Mock).mockImplementation(async ({ path }: { path: string }) => {
    requests.push(path)
    return { json: async () => ({ tracks: [], page: { offset: 0, limit: 100, total: 0 } }) }
  })
  ;(requestJSONwithCredentials as Mock).mockImplementation(async ({ path }: { path: string }) => {
    requests.push(path)
    return { tracks: [], page: { offset: 0, limit: 0, total: 0 }, meta: { cartSearch: null } }
  })
  app = new App({})
  app.setState = (update: unknown) => {
    const partial = typeof update === 'function' ? update(app.state) : update
    if (partial) app.state = { ...app.state, ...partial }
  }
  app.state = { ...app.state, listState: 'new', stores: [], carts: [] }
})

test("the player's Find similar starts with Unheard only ticked and New artists only unticked", async () => {
  app.state = { ...app.state, searchFilters: { newArtistsOnly: 'true' } }
  await app.searchEventHandler({ detail: { q: 'track:~42', names: 'track:~42=Seed', onlyNew: true } })
  expect(app.similarTrackSearchFilters()).toEqual({ onlyNew: true, newArtistsOnly: false })
  expect(lastRequest().get('onlyNew')).toBe('true')
  expect(lastRequest().has('newArtistsOnly')).toBe(false)
})

test('ticking New artists only searches again with it, in place of the current address', async () => {
  await app.search([similarTerm], { onlyNew: true })
  const historyLength = window.history.length

  await app.updateSimilarSearchFilters({ newArtistsOnly: true })

  expect(lastRequest().get('newArtistsOnly')).toBe('true')
  expect(lastRequest().get('onlyNew')).toBe('true')
  expect(new URLSearchParams(window.location.search).get('newArtistsOnly')).toBe('true')
  expect(window.history.length).toBe(historyLength)
  expect(app.similarTrackSearchFilters()).toEqual({ onlyNew: true, newArtistsOnly: true })
})

test('unticking Unheard only searches again with heard tracks', async () => {
  await app.search([similarTerm], { onlyNew: true })
  await app.updateSimilarSearchFilters({ onlyNew: false })
  expect(lastRequest().get('onlyNew')).toBe('')
  expect(app.similarTrackSearchFilters()).toEqual({ onlyNew: false, newArtistsOnly: false })
})

test('only a track similarity search shows the filters', async () => {
  await app.search([{ type: 'text', value: 'dub' }], {})
  expect(app.similarTrackSearchFilters()).toBe(null)
})

test('a cart similarity search hides heard tracks until Unheard only is unticked', async () => {
  await app.search([cartTerm], {})
  expect(app.state.cartSearch.onlyNew).toBe(true)
  expect(lastRequest().get('onlyNew')).toBe('true')
  expect(app.similarTrackSearchFilters()).toBe(null)

  await app.updateCartSearch({ onlyNew: false })
  expect(lastRequest().get('onlyNew')).toBe('false')
  expect(requests).toHaveLength(2)
})
