
import { expect } from 'chai'
import express = require('express')
import request = require('supertest')
import passport = require('passport')
import { test } from 'cascade-test'
import authRoutes = require('../../../../routes/auth')
import { createUsedChallengeStore } from '../../../../routes/shared/cli-auth-code'

const { createAuthRouter } = authRoutes
// The tests hand the router partial fakes (config, token server, stores), so they are typed loosely and
// cast to the router's real option type where they are passed in.
type AuthRouterOptions = NonNullable<Parameters<typeof createAuthRouter>[0]>

const cliLinkQuery = (codeChallenge: string) => ({
  callbackPort: 43110,
  code_challenge: codeChallenge,
  code_challenge_method: 'S256',
  state: 'cli-state-1',
})

const baseConfig = {
  frontendURL: 'https://fomoplayer.com',
  apiOrigin: 'https://fomoplayer.com',
  allowedOrigins: [],
  allowedOriginRegexes: [],
  isPreviewEnv: false,
  previewAllowedGoogleSubs: [],
  maxAccountCount: 100,
}

// A backend that signs in with Google itself, as production does.
const googleConfig = { ...baseConfig, googleClientId: 'google-client-id', googleClientSecret: 'google-client-secret' }

type SessionData = Record<string, any> // the session's fields vary per test

const buildAppWithSession = (
  session: SessionData = {},
  {
    usedChallenges = createUsedChallengeStore(),
    issueCodeFn = () => 'issued-code',
    config = baseConfig,
  }: {
    usedChallenges?: unknown
    issueCodeFn?: (userId: number, codeChallenge: string) => string
    config?: unknown
  } = {},
) => {
  const app = express()
  let sessionStore: SessionData = { ...session }
  app.use((req: express.Request, _: express.Response, next: express.NextFunction) => {
    const proxy = new Proxy<SessionData>(
      {},
      {
        get: (_t, key) => sessionStore[key as string],
        set: (_t, key, value) => {
          sessionStore[key as string] = value
          return true
        },
        deleteProperty: (_t, key) => {
          delete sessionStore[key as string]
          return true
        },
        has: (_t, key) => key in sessionStore,
        ownKeys: () => Reflect.ownKeys(sessionStore),
        getOwnPropertyDescriptor: (_t, key) => Object.getOwnPropertyDescriptor(sessionStore, key),
      },
    )
    req.session = proxy as unknown as typeof req.session
    const isAuthenticated = Boolean(session.userId)
    req.isAuthenticated = (() => isAuthenticated) as typeof req.isAuthenticated
    if (isAuthenticated) req.user = { id: session.userId }
    // Simulate passport's session.regenerate() inside req.login() — wipes prior data.
    req.login = ((_: unknown, cb: () => void) => {
      sessionStore = {}
      cb()
    }) as typeof req.login
    next()
  })
  app.use('/api/auth', createAuthRouter({ config, usedChallenges, issueCodeFn } as AuthRouterOptions))
  return { app, getSession: () => sessionStore }
}

const withPatchedPassportAuthenticate = async <T>(authenticateImpl: unknown, run: () => Promise<T>) => {
  const original = passport.authenticate
  passport.authenticate = authenticateImpl as typeof passport.authenticate
  try {
    return await run()
  } finally {
    passport.authenticate = original
  }
}

test({
  'GET /login/cli shows "already used" instead of consent after the link was approved': async () => {
    const issued: string[] = []
    const { app, getSession } = buildAppWithSession(
      { userId: 42 },
      {
        issueCodeFn: (userId: number, codeChallenge: string) => {
          issued.push(codeChallenge)
          return `code-${issued.length}`
        },
      },
    )

    const consent = await request(app).get('/api/auth/login/cli').query(cliLinkQuery('approved-challenge'))
    expect(consent.text).to.include('Grant CLI access?')
    const confirm = await request(app).post('/api/auth/login/cli/confirm')
    expect(confirm.status).to.equal(302)
    expect(confirm.headers.location).to.equal('http://localhost:43110/?code=code-1&state=cli-state-1')

    const reopened = await request(app).get('/api/auth/login/cli').query(cliLinkQuery('approved-challenge'))
    expect(reopened.status).to.equal(410)
    expect(reopened.text).to.include('This link has already been used')
    expect(reopened.text).to.not.include('Grant CLI access?')
    expect(getSession().cliCodeChallenge).to.equal(undefined)

    const reconfirm = await request(app).post('/api/auth/login/cli/confirm')
    expect(reconfirm.status).to.equal(400)
    expect(issued).to.deep.equal(['approved-challenge'])
  },

  'POST /login/cli/confirm issues no second code for an already approved request': async () => {
    const issued: string[] = []
    const usedChallenges = createUsedChallengeStore()
    const pending = {
      userId: 42,
      cliCallbackPort: 43110,
      cliCodeChallenge: 'double-submit',
      cliCodeChallengeMethod: 'S256',
      cliState: 'cli-state-1',
    }
    const issueCodeFn = (userId: number, codeChallenge: string) => {
      issued.push(codeChallenge)
      return 'code'
    }
    // Two sessions (e.g. two tabs) holding the same pending request.
    const first = await request(buildAppWithSession(pending, { usedChallenges, issueCodeFn }).app).post(
      '/api/auth/login/cli/confirm',
    )
    const second = await request(buildAppWithSession(pending, { usedChallenges, issueCodeFn }).app).post(
      '/api/auth/login/cli/confirm',
    )
    expect(first.status).to.equal(302)
    expect(second.status).to.equal(410)
    expect(second.text).to.include('This link has already been used')
    expect(issued).to.deep.equal(['double-submit'])
  },

  'GET /login/cli shows "already used" after the link was denied': async () => {
    const { app, getSession } = buildAppWithSession({ userId: 42 })
    await request(app).get('/api/auth/login/cli').query(cliLinkQuery('denied-challenge'))
    const deny = await request(app).post('/api/auth/login/cli/deny')
    expect(deny.text).to.include('Access denied')
    expect(getSession().cliCodeChallenge).to.equal(undefined)

    const reopened = await request(app).get('/api/auth/login/cli').query(cliLinkQuery('denied-challenge'))
    expect(reopened.status).to.equal(410)
    expect(reopened.text).to.include('This link has already been used')

    const fresh = await request(app).get('/api/auth/login/cli').query(cliLinkQuery('new-challenge'))
    expect(fresh.status).to.equal(200)
    expect(fresh.text).to.include('Grant CLI access?')
  },

  'GET /login/cli shows login-failed page even when authenticated': async () => {
    const { app } = buildAppWithSession({ userId: 42 })
    const response = await request(app).get('/api/auth/login/cli').query({
      callbackPort: 43110,
      code_challenge: 'pkce-challenge',
      code_challenge_method: 'S256',
      state: 'cli-state-1',
      loginFailed: 'true',
    })

    expect(response.status).to.equal(200)
    expect(response.text).to.include('CLI login failed')
    expect(response.text).to.not.include('Grant CLI access?')
  },

  'GET /login/cli shows consent page when authenticated without loginFailed flag': async () => {
    const { app } = buildAppWithSession({ userId: 42 })
    const response = await request(app).get('/api/auth/login/cli').query({
      callbackPort: 43110,
      code_challenge: 'pkce-challenge',
      code_challenge_method: 'S256',
      state: 'cli-state-1',
    })

    expect(response.status).to.equal(200)
    expect(response.text).to.include('Grant CLI access?')
    expect(response.text).to.not.include('CLI login failed')
  },

  'GET /login/cli/google carries CLI PKCE fields via OIDC state': async () => {
    const calls: Array<{ strategy: string; options: unknown }> = []
    const { app } = buildAppWithSession({
      cliCodeChallenge: 'challenge-123',
      cliCodeChallengeMethod: 'S256',
      cliState: 'state-123',
    })
    const response = await withPatchedPassportAuthenticate((strategy: string, options: unknown) => {
      calls.push({ strategy, options })
      return (_: express.Request, res: express.Response) => res.status(204).end()
    }, async () =>
      request(app).get('/api/auth/login/cli/google').query({ callbackPort: 43110 }),
    )

    expect(response.status).to.equal(204)
    expect(calls).to.have.length(1)
    expect(calls[0].strategy).to.equal('openidconnect')
    expect(calls[0].options).to.deep.equal({
      state: {
        returnToCli: true,
        cliCallbackPort: 43110,
        cliCodeChallenge: 'challenge-123',
        cliCodeChallengeMethod: 'S256',
        cliState: 'state-123',
      },
      prompt: 'select_account',
    })
  },

  'GET /login/cli/google rejects missing PKCE values in session': async () => {
    let called = false
    const { app } = buildAppWithSession({ cliCodeChallengeMethod: 'S256' })
    const response = await withPatchedPassportAuthenticate(() => {
      called = true
      return (_: express.Request, res: express.Response) => res.status(204).end()
    }, async () =>
      request(app).get('/api/auth/login/cli/google').query({ callbackPort: 43110 }),
    )

    expect(response.status).to.equal(400)
    expect(response.body).to.deep.equal({ error: 'Session missing PKCE parameters' })
    expect(called).to.equal(false)
  },

  'GET /login/google/return restores CLI PKCE session and redirects back to /login/cli': async () => {
    const { app, getSession } = buildAppWithSession({})
    const response = await withPatchedPassportAuthenticate((strategy: string, handler: (...args: unknown[]) => unknown) => {
      return (req: express.Request, res: express.Response, next: express.NextFunction) => {
        expect(strategy).to.equal('openidconnect')
        return handler(null, { id: 42 }, {
          state: {
            returnToCli: true,
            cliCallbackPort: '43110',
            cliCodeChallenge: 'challenge-from-oidc',
            cliCodeChallengeMethod: 'S256',
            cliState: 'state-from-oidc',
          },
        })
      }
    }, async () =>
      request(app).get('/api/auth/login/google/return').query({ code: 'oidc-code', state: 'opaque-state' }),
    )

    expect(response.status).to.equal(302)
    expect(response.headers.location).to.equal('https://fomoplayer.com/api/auth/login/cli?callbackPort=43110')
    const sessionStore = getSession()
    expect(sessionStore.cliCallbackPort).to.equal(43110)
    expect(sessionStore.cliCodeChallenge).to.equal('challenge-from-oidc')
    expect(sessionStore.cliCodeChallengeMethod).to.equal('S256')
    expect(sessionStore.cliState).to.equal('state-from-oidc')
  },

  'GET /login/google/return CLI PKCE session survives passport session regeneration': async () => {
    const { app, getSession } = buildAppWithSession({
      cliCallbackPort: 43110,
      cliCodeChallenge: 'pre-oidc-challenge',
      cliCodeChallengeMethod: 'S256',
      cliState: 'pre-oidc-state',
    })
    await withPatchedPassportAuthenticate((strategy: string, handler: (...args: unknown[]) => unknown) => {
      return (req: express.Request, res: express.Response, next: express.NextFunction) => {
        return handler(null, { id: 42 }, {
          state: {
            returnToCli: true,
            cliCallbackPort: '43110',
            cliCodeChallenge: 'challenge-from-oidc',
            cliCodeChallengeMethod: 'S256',
            cliState: 'state-from-oidc',
          },
        })
      }
    }, async () =>
      request(app).get('/api/auth/login/google/return').query({ code: 'oidc-code', state: 'opaque-state' }),
    )

    const sessionStore = getSession()
    expect(sessionStore.cliCodeChallenge).to.equal('challenge-from-oidc')
    expect(sessionStore.cliCodeChallengeMethod).to.equal('S256')
    expect(sessionStore.cliState).to.equal('state-from-oidc')
    expect(sessionStore.cliCallbackPort).to.equal(43110)
  },

  'GET /login/cli sends a signed-in user to the Google account chooser before the approval page': async () => {
    const { app } = buildAppWithSession({ userId: 42 }, { config: googleConfig })
    const response = await request(app).get('/api/auth/login/cli').query(cliLinkQuery('choose-first'))

    expect(response.status).to.equal(302)
    expect(response.headers.location).to.equal('https://fomoplayer.com/api/auth/login/cli/google?callbackPort=43110')
    expect(response.text).to.not.include('Grant CLI access?')
  },

  'GET /login/cli shows the approval page once the Google account was chosen for this request': async () => {
    const { app } = buildAppWithSession({ userId: 42 }, { config: googleConfig })
    await withPatchedPassportAuthenticate((strategy: string, handler: (...args: unknown[]) => unknown) => (req: express.Request, res: express.Response) =>
      handler(null, { id: 42 }, {
        state: {
          returnToCli: true,
          cliCallbackPort: '43110',
          cliCodeChallenge: 'chosen-challenge',
          cliCodeChallengeMethod: 'S256',
          cliState: 'cli-state-1',
        },
      }),
    async () => request(app).get('/api/auth/login/google/return').query({ code: 'oidc-code', state: 'opaque-state' }))

    const chosen = await request(app).get('/api/auth/login/cli').query(cliLinkQuery('chosen-challenge'))
    expect(chosen.status).to.equal(200)
    expect(chosen.text).to.include('Grant CLI access?')

    const nextLink = await request(app).get('/api/auth/login/cli').query(cliLinkQuery('another-challenge'))
    expect(nextLink.status).to.equal(302)
    expect(nextLink.headers.location).to.include('/api/auth/login/cli/google')
  },

  'GET /login/cli goes straight to the approval page on a backend without Google sign-in': async () => {
    const { app } = buildAppWithSession({ userId: 42 })
    const response = await request(app).get('/api/auth/login/cli').query(cliLinkQuery('no-google'))

    expect(response.status).to.equal(200)
    expect(response.text).to.include('Grant CLI access?')
  },
})
