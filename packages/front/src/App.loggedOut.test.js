import App from './App'
import { requestJSONwithCredentials, requestWithCredentials } from './request-json-with-credentials'

// A visitor who is not logged in: every request for the user's data answers 401. The startup loads must fail as one
// handled error, so no request failure is left for the page-wide handler that raises the error notice. The App is
// used without rendering; the requests are the boundary.

jest.mock('./request-json-with-credentials.js', () => ({
  requestJSONwithCredentials: jest.fn(),
  requestWithCredentials: jest.fn(),
}))

const notLoggedIn = async () => {
  const error = new Error('Request failed')
  error.response = { status: 401 }
  throw error
}

let unhandled
const onUnhandled = (reason) => unhandled.push(reason)

beforeEach(() => {
  unhandled = []
  process.on('unhandledRejection', onUnhandled)
  requestWithCredentials.mockImplementation(notLoggedIn)
  requestJSONwithCredentials.mockImplementation(notLoggedIn)
})

afterEach(() => {
  process.off('unhandledRejection', onUnhandled)
})

test('loading the user data while logged out leaves no request failure unhandled', async () => {
  const app = new App({})
  app.setState = (update) => {
    const partial = typeof update === 'function' ? update(app.state) : update
    if (partial) app.state = { ...app.state, ...partial }
  }

  await expect(app.updateStatesFromServer()).rejects.toMatchObject({ response: { status: 401 } })
  // Node reports an unhandled rejection after the microtask queue drains
  await new Promise((resolve) => setTimeout(resolve, 0))

  expect(unhandled).toEqual([])
})
