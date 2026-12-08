import { vi } from 'vitest'
import App from './App'

// A visitor who is not logged in: every request for the user's data answers 401. The startup loads must fail as one
// handled error, so no request failure is left for the page-wide handler that raises the error notice. The App is
// used without rendering; the requests are the boundary.

// Plain functions, not vi.fn(): a vi.fn() mock attaches its own handler to every promise it returns (to record the
// result), which would hide the very rejection this test looks for.
vi.mock('./request-json-with-credentials', () => {
  const notLoggedIn = async () => {
    const error = new Error('Request failed') as Error & { response: { status: number } }
    error.response = { status: 401 }
    throw error
  }
  return { requestJSONwithCredentials: notLoggedIn, requestWithCredentials: notLoggedIn }
})

let unhandled: unknown[]
const onUnhandled = (reason: unknown) => unhandled.push(reason)

beforeEach(() => {
  unhandled = []
  process.on('unhandledRejection', onUnhandled)
})

afterEach(() => {
  process.off('unhandledRejection', onUnhandled)
})

test('loading the user data while logged out leaves no request failure unhandled', async () => {
  // The App is driven without rendering, so its state and setState are replaced by hand.
  // (any: test double of the App instance)
  const app: any = new App({})
  app.setState = (update: unknown) => {
    const partial = typeof update === 'function' ? update(app.state) : update
    if (partial) app.state = { ...app.state, ...partial }
  }

  await expect(app.updateStatesFromServer()).rejects.toMatchObject({ response: { status: 401 } })
  // Node reports an unhandled rejection after the microtask queue drains
  await new Promise((resolve) => setTimeout(resolve, 0))

  expect(unhandled).toEqual([])
})
