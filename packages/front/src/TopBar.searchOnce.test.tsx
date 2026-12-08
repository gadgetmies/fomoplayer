import { vi, type Mock } from 'vitest'
import React from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { MemoryRouter } from 'react-router-dom'
import { library } from '@fortawesome/fontawesome-svg-core'
import { fas } from '@fortawesome/free-solid-svg-icons'
import TopBar from './TopBar'
import { requestJSONwithCredentials } from './request-json-with-credentials'

// Every search the top bar starts adds a browser history entry, so one action in the bar must start exactly one
// search: a second, identical search makes the first Back land on the same search, which looks like Back does
// nothing. The searches the top bar asks the app for are the output.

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
          listState="new"
          searchActive={false}
          searchTerms={[]}
          searchBarResetCount={0}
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

const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      vi.advanceTimersByTime(1500)
      await Promise.resolve()
    })
  }
}

const input = () => container.querySelector('input.search')

// React tracks the input's value itself, so the value is set through the prototype's setter.
const type = (value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(input(), value)
    input()!.dispatchEvent(new Event('input', { bubbles: true }))
  })

const pressEnter = () =>
  act(() => {
    input()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })

const searchedQueries = (onSearch: Mock) =>
  onSearch.mock.calls.map(([terms]: { value: string }[][]) => terms.map(({ value }) => value).join(' '))

test('typing words and pressing Enter searches once', async () => {
  const onSearch = vi.fn()
  renderTopBar({ onSearch })
  type('noisia')
  pressEnter()
  await settle()
  expect(searchedQueries(onSearch)).toEqual(['noisia'])
})

test('a word finished with a space and then Enter searches once', async () => {
  const onSearch = vi.fn()
  renderTopBar({ onSearch })
  type('noisia ')
  pressEnter()
  await settle()
  expect(searchedQueries(onSearch)).toEqual(['noisia'])
})

test('the bar looking up the name of an artist in the shown search starts no new search', async () => {
  const onSearch = vi.fn()
  // An artist without a name, as in a link that has only the id: the bar asks for the name and fills it in.
  const artist = { type: 'artist', value: 'artist:7', id: 7 }
  renderTopBar({ onSearch, searchTerms: [artist], searchBarResetCount: 1, searchActive: true, listState: 'search' })
  await settle()
  expect(container.querySelector('.search_pill')!.textContent).toBe('artistNoisia')
  expect(onSearch).not.toHaveBeenCalled()
})
