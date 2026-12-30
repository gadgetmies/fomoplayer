import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import App from './App'

// The app asks the server for the user as soon as it mounts. There is no server in the test: the requests stay
// pending (under Jest the failed connection was only logged, under Vitest it fails the run).
vi.mock('./request-json-with-credentials', () => ({
  requestJSONwithCredentials: vi.fn(() => new Promise(() => {})),
  requestWithCredentials: vi.fn(() => new Promise(() => {})),
}))

it('renders without crashing', async () => {
  const div = document.createElement('div')
  await act(async () => createRoot(div).render(<App />))
})
