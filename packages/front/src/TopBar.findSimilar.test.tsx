import { vi, type Mock } from 'vitest'
import React from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { MemoryRouter } from 'react-router-dom'
import { library } from '@fortawesome/fontawesome-svg-core'
import { fas } from '@fortawesome/free-solid-svg-icons'
import TopBar from './TopBar'
import { requestJSONwithCredentials } from './request-json-with-credentials'

// "Find similar" on the player replaces the search: the search bar then shows only the similarity term, whatever it
// showed before (typed words, an artist, label or release), and no later search brings the old terms back. The
// app's search terms and its search-bar reset count are the inputs (as App sets them); the searches the top bar
// starts are the output.

library.add(fas)
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('./request-json-with-credentials', () => ({
  requestJSONwithCredentials: vi.fn(),
  requestWithCredentials: vi.fn(),
}))

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(requestJSONwithCredentials).mockImplementation(async ({ path = '' }: { path?: string }) => {
    if (path === '/genres') return []
    if (path.startsWith('/tracks/')) return { tracks: [{ id: 42, title: 'Similar Seed' }] }
    if (path.startsWith('/artists/')) return { name: 'Noisia' }
    return []
  })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
})

const renderTopBar = (props: Partial<React.ComponentProps<typeof TopBar>> & { onSearch: Mock }) =>
  act(() => {
    root.render(
      <MemoryRouter>
        <TopBar
          notifications={[]}
          userSettings={{ emailVerified: true }}
          emailVerified
          carts={[{ uuid: 'default-cart', name: 'Default', isDefault: true }]}
          stores={[]}
          listState="search"
          searchActive
          searchFilters={{}}
          handleToggleNotificationClick={() => {}}
          onSelectCart={() => {}}
          onKeyboardShortcutsClicked={() => {}}
          onOnboardingButtonClicked={() => {}}
          onLogoutClicked={() => {}}
          {...props}
        />
      </MemoryRouter>,
    )
  })

const pillTexts = () => [...container.querySelectorAll('.search_pill')].map((pill) => pill.textContent)

const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      vi.runOnlyPendingTimers()
      await Promise.resolve()
    })
  }
}

// As App sets it for the player's "Find similar": the track's name comes with the term.
const findSimilarTerm = { type: 'track', value: 'track:~42', id: 42, similar: true, name: 'Similar Seed' }

test.each([
  ['typed words', [{ type: 'text', value: 'noisia' }]],
  ['an artist', [{ type: 'artist', value: 'artist:7', id: 7, name: 'Noisia' }]],
  [
    'an artist and typed words',
    [
      { type: 'artist', value: 'artist:7', id: 7, name: 'Noisia' },
      { type: 'text', value: 'dub' },
    ],
  ],
])('Find similar replaces %s in the search bar', async (_, previousTerms) => {
  const onSearch = vi.fn()
  renderTopBar({ searchTerms: previousTerms, searchBarResetCount: 0, onSearch })
  await settle()
  onSearch.mockClear()

  renderTopBar({ searchTerms: [findSimilarTerm], searchBarResetCount: 1, onSearch })
  await settle()

  expect(pillTexts()).toEqual(['track~Similar Seed'])
  // The app has already searched for the similar tracks; the bar starts no search of its own.
  expect(onSearch).not.toHaveBeenCalled()
})
