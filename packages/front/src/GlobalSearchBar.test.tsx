import React from 'react'
import { createRoot, Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { library } from '@fortawesome/fontawesome-svg-core'
import { fas } from '@fortawesome/free-solid-svg-icons'
import GlobalSearchBar from './GlobalSearchBar'

library.add(fas)

// A disabled search bar (the cart filter while a cart loads) cannot be changed: its input is disabled, its pills
// cannot be removed and it offers no clear button. Enabled, the same bar offers all three.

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

const renderBar = (props: Partial<React.ComponentProps<typeof GlobalSearchBar>>) =>
  act(() => {
    root.render(
      <GlobalSearchBar
        placeholder="Filter"
        terms={[{ type: 'text', value: 'noisia' }]}
        onChange={() => {}}
        onSearch={() => {}}
        onClearSearch={() => {}}
        {...props}
      />,
    )
  })

test('a disabled search bar cannot be edited, have its pills removed or be cleared', () => {
  renderBar({ disabled: true })
  expect(container.querySelector('input')!.disabled).toBe(true)
  expect(container.querySelector<HTMLButtonElement>('.search_pill_remove')!.disabled).toBe(true)
  expect(container.querySelector('.clear-search')).toBeNull()
})

test('an enabled search bar can be edited, have its pills removed and be cleared', () => {
  renderBar({ disabled: false })
  expect(container.querySelector('input')!.disabled).toBe(false)
  expect(container.querySelector<HTMLButtonElement>('.search_pill_remove')!.disabled).toBe(false)
  expect(container.querySelector('.clear-search')).not.toBeNull()
})
