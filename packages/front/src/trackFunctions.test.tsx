import { vi } from 'vitest'
import React from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { followableNameLinks } from './trackFunctions'

// An artist or label link that starts a search in the app says in its tooltip that Shift-click adds the entity to
// the current search, and Shift-click does add it. A plain link (no search handler) has no such tooltip.

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const renderLinks = (onEntityClick: ((...args: unknown[]) => void) | null) =>
  act(() => {
    root.render(
      <MemoryRouter>
        {followableNameLinks([{ id: 7, name: 'Noisia' }], {}, 'artist', ', ', ' & ', onEntityClick)}
      </MemoryRouter>,
    )
  })

test('a searching entity link tells about Shift-click, and Shift-click adds to the search', () => {
  const onEntityClick = vi.fn()
  renderLinks(onEntityClick)
  const link = container.querySelector('a')
  expect(link!.title).toBe('Search for Noisia. Shift-click to add to the search.')

  act(() => link!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true })))
  expect(onEntityClick).toHaveBeenCalledWith('artist', 7, 'Noisia', true)
})

test('a plain entity link has no Shift-click tooltip', () => {
  renderLinks(null)
  expect(container.querySelector('a')!.title).toBe('')
})
