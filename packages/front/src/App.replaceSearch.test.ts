import { vi } from 'vitest'
import App from './App'
import { searchTermsToQueryString } from './searchTerms'

// A search started outside the search bar replaces the current search, so the bar is reset to exactly its terms:
// the player's "Find similar", an artist or label link in the track list and a cart's "Find similar". Adding an
// entity with Shift keeps the current terms and does not reset the bar. The App is used without rendering; the
// search it starts is the boundary.

vi.mock('./request-json-with-credentials', () => ({
  requestJSONwithCredentials: vi.fn(),
  requestWithCredentials: vi.fn(),
}))

const previousTerms = [
  { type: 'artist', value: 'artist:7', id: 7, name: 'Noisia' },
  { type: 'text', value: 'dub' },
]

// The tests replace the app's `setState` and `search` with stand-ins, which the class types do not allow.
let app: any

beforeEach(() => {
  app = new App({})
  app.setState = (update: any) => {
    const partial = typeof update === 'function' ? update(app.state) : update
    if (partial) app.state = { ...app.state, ...partial }
  }
  app.state = { ...app.state, listState: 'search', searchTerms: previousTerms, searchBarResetCount: 3 }
  app.search = vi.fn(async () => {})
})

const searchedQuery = () => searchTermsToQueryString(app.search.mock.calls.at(-1)[0])

test("the player's Find similar searches only the similar term, with its name, and resets the bar", async () => {
  await app.searchEventHandler({
    detail: { q: 'track:~42', names: 'track:~42=Similar%20Seed', onlyNew: true },
  })
  expect(searchedQuery()).toBe('track:~42')
  expect(app.state.searchTerms).toEqual([
    expect.objectContaining({ type: 'track', id: 42, similar: true, name: 'Similar Seed' }),
  ])
  expect(app.state.searchBarResetCount).toBe(4)
  expect(app.search.mock.calls.at(-1)[1]).toEqual(expect.objectContaining({ onlyNew: true }))
})

test('an artist link replaces the search and resets the bar', () => {
  app.addEntityToSearch('label', 9, 'Vision')
  expect(searchedQuery()).toBe('label:9')
  expect(app.state.searchBarResetCount).toBe(4)
})

test('an artist link with Shift adds to the search and keeps the bar', () => {
  app.addEntityToSearch('label', 9, 'Vision', true)
  expect(searchedQuery()).toBe('artist:7 label:9 dub')
  expect(app.state.searchBarResetCount).toBe(3)
})

test("a cart's Find similar replaces the search and resets the bar", () => {
  app.findSimilarToCart({ uuid: '0b8f5a52-3d1e-4c55-9f3a-1d2e3f4a5b6c', name: 'Picks' })
  expect(searchedQuery()).toBe('cart:~0b8f5a52-3d1e-4c55-9f3a-1d2e3f4a5b6c')
  expect(app.state.searchBarResetCount).toBe(4)
})
