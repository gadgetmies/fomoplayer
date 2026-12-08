import { vi } from 'vitest'
import App from './App'
import { requestWithCredentials } from './request-json-with-credentials'
import { browserHistory } from './searchHistory'

// The browser's address is the search: Back and Forward show the terms and results of the address they land on, at
// once, without adding history entries of their own. The App is used without rendering; the browser history (jsdom's,
// through the history the router uses) and the track requests are the boundary.

vi.mock('./request-json-with-credentials', () => ({
  requestJSONwithCredentials: vi.fn(),
  requestWithCredentials: vi.fn(),
}))

const tracksFor = (query: string | null) => [{ id: (query as string).length, title: `Result of ${query}` }]

// The tests replace the app's `setState` with a synchronous stand-in, which the class types do not allow.
let app: any
let requestedQueries: (string | null)[]
let stopListening: () => void

beforeEach(() => {
  browserHistory.replace('/tracks/new')
  requestedQueries = []
  vi.mocked(requestWithCredentials).mockImplementation((async ({ path }: { path: string }) => {
    const query = new URLSearchParams(path.split('?')[1]).get('q')
    requestedQueries.push(query)
    const tracks = tracksFor(query)
    return { json: async () => ({ tracks, page: { offset: 0, limit: 100, total: tracks.length } }) }
  }) as unknown as typeof requestWithCredentials)
  app = new App({})
  // As React would, but at once; then componentDidUpdate, which reads the address
  app.setState = (update: any) => {
    const partial = typeof update === 'function' ? update(app.state) : update
    if (partial) app.state = { ...app.state, ...partial }
    app.componentDidUpdate()
  }
  app.state = { ...app.state, listState: 'new', stores: [], carts: [] }
  app.syncStateWithLocation()
  // What the router's LocationWatcher does
  stopListening = browserHistory.listen((location) => app.syncStateWithLocation(location))
})

afterEach(() => stopListening())

const text = (value: string) => ({ type: 'text', value })
const artist = { type: 'artist', value: 'artist:7', id: 7, name: 'Noisia' }

// The browser's Back and Forward buttons: the address changes and the browser fires popstate (a moment later)
const pressBrowserButton = (go: () => void) =>
  new Promise((resolve) => {
    window.addEventListener('popstate', () => setTimeout(resolve, 0), { once: true })
    go()
  })
const back = () => pressBrowserButton(() => window.history.back())

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

const shown = () => ({
  terms: app.state.searchTerms.map(({ value }: { value: string }) => value).join(' '),
  results: app.state.searchResults.map(({ title }: { title: string }) => title),
  listState: app.state.listState,
})

test('searching the same again adds no history entry: one Back leaves the search', async () => {
  await app.search([text('dub')], {})
  await app.search([text('dub')], {})
  await back()
  expect(window.location.pathname).toBe('/tracks/new')
  expect(shown().listState).toBe('new')
})

test('Back to an earlier search shows its terms and results at once, without a request or a history entry', async () => {
  await app.search([artist], {})
  await app.search([text('dub')], {})
  requestedQueries = []
  const resetCountBefore = app.state.searchBarResetCount

  await back()

  expect(shown()).toEqual({ terms: 'artist:7', results: ['Result of artist:7'], listState: 'search' })
  expect(app.state.searchTerms[0].name).toBe('Noisia')
  expect(app.state.searchInProgress).toBe(false)
  // The bar is reset to the restored terms, so the words typed for the later search do not stay in it.
  expect(app.state.searchBarResetCount).toBe(resetCountBefore + 1)
  await flush()
  expect(requestedQueries).toEqual([])
  // Showing it added no entry: the next Back leaves the search
  await back()
  expect(window.location.pathname).toBe('/tracks/new')
})

test('an address with a search not shown before in this page load is searched without another history entry', async () => {
  browserHistory.push('/search?q=artist%3A7&names=artist%3A7%3DNoisia')
  expect(shown()).toEqual({ terms: 'artist:7', results: [], listState: 'search' })
  expect(app.state.searchInProgress).toBe(true)
  await flush()
  expect(shown().results).toEqual(['Result of artist:7'])
  expect(requestedQueries).toEqual(['artist:7'])
  await back()
  expect(window.location.pathname).toBe('/tracks/new')
})

test('Back to the track list from a search empties the search bar', async () => {
  await app.search([text('dub')], {})
  const resetCountBefore = app.state.searchBarResetCount
  await back()
  expect(shown()).toEqual(expect.objectContaining({ terms: '', listState: 'new' }))
  expect(app.state.searchBarResetCount).toBe(resetCountBefore + 1)
})

test('a slower earlier search finishing after Back does not replace the restored results', async () => {
  await app.search([text('dub')], {})
  let finishSlowSearch: () => void = () => {}
  vi.mocked(requestWithCredentials).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishSlowSearch = () =>
          resolve({
            json: async () => ({ tracks: tracksFor('slow'), page: { offset: 0, limit: 100, total: 1 } }),
          } as Response)
      }),
  )
  const slowSearch = app.search([text('slow')], {})
  await back()
  finishSlowSearch()
  await slowSearch
  expect(shown()).toEqual({ terms: 'dub', results: ['Result of dub'], listState: 'search' })
  expect(app.state.searchInProgress).toBe(false)
})

test('a track added to a cart is in that cart when Back shows the search again', async () => {
  await app.search([text('dub')], {})
  const trackId = app.state.searchResults[0].id
  await app.search([text('other')], {})
  app.state = { ...app.state, carts: [{ id: 1, uuid: 'cart-1', tracks: [] }] }
  app.applyCartMutation({ id: 1, uuid: 'cart-1' }, { trackId, cartId: 1, op: 'add' })

  await back()
  expect(app.state.searchResults[0].carts).toEqual([{ uuid: 'cart-1' }])
})
