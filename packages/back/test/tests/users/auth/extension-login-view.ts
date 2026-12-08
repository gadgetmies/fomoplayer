
import { expect } from 'chai'
import crypto = require('crypto')
import express = require('express')
import request = require('supertest')
import passport = require('passport')
import { test } from 'cascade-test'
import authRoutes = require('../../../../routes/auth')

const { createAuthRouter } = authRoutes
// The tests hand the router partial fakes (config, token server, stores), so they are typed loosely and
// cast to the router's real option type where they are passed in.
type AuthRouterOptions = NonNullable<Parameters<typeof createAuthRouter>[0]>

const ALLOWED_EXTENSION_ID = 'abcdefghijklmnopabcdefghijklmnop'
const ALLOWED_REDIRECT_URI = `chrome-extension://${ALLOWED_EXTENSION_ID}/auth-callback.html`

const generatePrivateKey = () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  return privateKey.export({ type: 'pkcs8', format: 'pem' })
}

const baseConfig = (privateKeyPem: string | Buffer) => ({
  frontendURL: 'https://fomoplayer.com',
  apiOrigin: 'https://fomoplayer.com',
  allowedOrigins: [],
  allowedOriginRegexes: [],
  isPreviewEnv: false,
  previewAllowedGoogleSubs: [],
  extensionOauthAllowedIds: [ALLOWED_EXTENSION_ID],
  extensionOauthAllowedRedirectPatterns: [/^chrome-extension:\/\/[a-p]{32}\/auth-callback\.html$/],
  internalAuthHandoffPrivateKey: privateKeyPem,
  internalAuthHandoffKeyId: 'test-kid',
  internalAuthHandoffIssuer: 'https://fomoplayer.com',
  internalAuthApiAudience: 'https://api.fomoplayer.com',
  extensionAccessTokenTtlSeconds: 900,
  extensionRefreshTokenTtlSeconds: 60,
})

type SessionData = Record<string, any> // the session's fields vary per test

const buildAppWithSession = (session: SessionData = {}, { google = false }: { google?: boolean } = {}) => {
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
  const config = baseConfig(generatePrivateKey())
  // `google` makes this a backend that signs in with Google itself, as production does.
  if (google) Object.assign(config, { googleClientId: 'google-client-id', googleClientSecret: 'google-client-secret' })
  app.use('/api/auth', createAuthRouter({ config } as unknown as AuthRouterOptions))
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
  'GET /login/extension/google carries extension PKCE fields via OIDC state': async () => {
    const calls: Array<{ strategy: string; options: unknown }> = []
    const { app } = buildAppWithSession({
      extensionId: ALLOWED_EXTENSION_ID,
      extensionCodeChallenge: 'challenge-123',
      extensionCodeChallengeMethod: 'S256',
      extensionState: 'state-123',
      extensionRedirectUri: ALLOWED_REDIRECT_URI,
    })
    const response = await withPatchedPassportAuthenticate((strategy: string, options: unknown) => {
      calls.push({ strategy, options })
      return (_: express.Request, res: express.Response) => res.status(204).end()
    }, async () => request(app).get('/api/auth/login/extension/google'))

    expect(response.status).to.equal(204)
    expect(calls).to.have.length(1)
    expect(calls[0].strategy).to.equal('openidconnect')
    expect(calls[0].options).to.deep.equal({
      state: {
        returnToExtension: true,
        extensionId: ALLOWED_EXTENSION_ID,
        extensionCodeChallenge: 'challenge-123',
        extensionCodeChallengeMethod: 'S256',
        extensionState: 'state-123',
        extensionRedirectUri: ALLOWED_REDIRECT_URI,
      },
      prompt: 'select_account',
    })
  },

  'GET /login/extension/google rejects missing extensionId in session': async () => {
    let called = false
    const { app } = buildAppWithSession({
      extensionCodeChallenge: 'challenge-123',
      extensionCodeChallengeMethod: 'S256',
      extensionState: 'state-123',
      extensionRedirectUri: ALLOWED_REDIRECT_URI,
    })
    const response = await withPatchedPassportAuthenticate(() => {
      called = true
      return (_: express.Request, res: express.Response) => res.status(204).end()
    }, async () => request(app).get('/api/auth/login/extension/google'))

    expect(response.status).to.equal(400)
    expect(response.body).to.deep.equal({ error: 'Session missing or invalid extensionId' })
    expect(called).to.equal(false)
  },

  'GET /login/extension/google rejects missing PKCE params in session': async () => {
    let called = false
    const { app } = buildAppWithSession({
      extensionId: ALLOWED_EXTENSION_ID,
      extensionRedirectUri: ALLOWED_REDIRECT_URI,
    })
    const response = await withPatchedPassportAuthenticate(() => {
      called = true
      return (_: express.Request, res: express.Response) => res.status(204).end()
    }, async () => request(app).get('/api/auth/login/extension/google'))

    expect(response.status).to.equal(400)
    expect(response.body).to.deep.equal({ error: 'Session missing PKCE parameters' })
    expect(called).to.equal(false)
  },

  'GET /login/extension/google rejects missing redirect_uri in session': async () => {
    let called = false
    const { app } = buildAppWithSession({
      extensionId: ALLOWED_EXTENSION_ID,
      extensionCodeChallenge: 'challenge-123',
      extensionCodeChallengeMethod: 'S256',
      extensionState: 'state-123',
    })
    const response = await withPatchedPassportAuthenticate(() => {
      called = true
      return (_: express.Request, res: express.Response) => res.status(204).end()
    }, async () => request(app).get('/api/auth/login/extension/google'))

    expect(response.status).to.equal(400)
    expect(response.body).to.deep.equal({ error: 'Session missing or invalid redirect_uri' })
    expect(called).to.equal(false)
  },

  'GET /login/google/return restores extension PKCE session and redirects back to /login/extension': async () => {
    const { app, getSession } = buildAppWithSession({})
    const response = await withPatchedPassportAuthenticate((strategy: string, handler: (...args: unknown[]) => unknown) => {
      return (req: express.Request, res: express.Response, next: express.NextFunction) => {
        expect(strategy).to.equal('openidconnect')
        return handler(null, { id: 42 }, {
          state: {
            returnToExtension: true,
            extensionId: ALLOWED_EXTENSION_ID,
            extensionCodeChallenge: 'challenge-from-oidc',
            extensionCodeChallengeMethod: 'S256',
            extensionState: 'state-from-oidc',
            extensionRedirectUri: ALLOWED_REDIRECT_URI,
          },
        })
      }
    }, async () =>
      request(app).get('/api/auth/login/google/return').query({ code: 'oidc-code', state: 'opaque-state' }),
    )

    expect(response.status).to.equal(302)
    expect(response.headers.location).to.equal('https://fomoplayer.com/api/auth/login/extension')
    const sessionStore = getSession()
    expect(sessionStore.extensionId).to.equal(ALLOWED_EXTENSION_ID)
    expect(sessionStore.extensionCodeChallenge).to.equal('challenge-from-oidc')
    expect(sessionStore.extensionCodeChallengeMethod).to.equal('S256')
    expect(sessionStore.extensionState).to.equal('state-from-oidc')
    expect(sessionStore.extensionRedirectUri).to.equal(ALLOWED_REDIRECT_URI)
  },

  'GET /login/google/return extension PKCE session survives passport session regeneration': async () => {
    const { app, getSession } = buildAppWithSession({
      extensionId: ALLOWED_EXTENSION_ID,
      extensionCodeChallenge: 'pre-oidc-challenge',
      extensionCodeChallengeMethod: 'S256',
      extensionState: 'pre-oidc-state',
      extensionRedirectUri: ALLOWED_REDIRECT_URI,
    })
    await withPatchedPassportAuthenticate((strategy: string, handler: (...args: unknown[]) => unknown) => {
      return (req: express.Request, res: express.Response, next: express.NextFunction) => {
        return handler(null, { id: 42 }, {
          state: {
            returnToExtension: true,
            extensionId: ALLOWED_EXTENSION_ID,
            extensionCodeChallenge: 'challenge-from-oidc',
            extensionCodeChallengeMethod: 'S256',
            extensionState: 'state-from-oidc',
            extensionRedirectUri: ALLOWED_REDIRECT_URI,
          },
        })
      }
    }, async () =>
      request(app).get('/api/auth/login/google/return').query({ code: 'oidc-code', state: 'opaque-state' }),
    )

    const sessionStore = getSession()
    expect(sessionStore.extensionId).to.equal(ALLOWED_EXTENSION_ID)
    expect(sessionStore.extensionCodeChallenge).to.equal('challenge-from-oidc')
    expect(sessionStore.extensionCodeChallengeMethod).to.equal('S256')
    expect(sessionStore.extensionState).to.equal('state-from-oidc')
    expect(sessionStore.extensionRedirectUri).to.equal(ALLOWED_REDIRECT_URI)
  },

  'GET /login/google/return rejects extension OIDC callback with disallowed extensionId in state': async () => {
    const { app } = buildAppWithSession({})
    const response = await withPatchedPassportAuthenticate((strategy: string, handler: (...args: unknown[]) => unknown) => {
      return (req: express.Request, res: express.Response, next: express.NextFunction) =>
        handler(null, { id: 42 }, {
          state: {
            returnToExtension: true,
            extensionId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
            extensionCodeChallenge: 'challenge-from-oidc',
            extensionCodeChallengeMethod: 'S256',
            extensionState: 'state-from-oidc',
            extensionRedirectUri: ALLOWED_REDIRECT_URI,
          },
        })
    }, async () =>
      request(app).get('/api/auth/login/google/return').query({ code: 'oidc-code', state: 'opaque-state' }),
    )

    expect(response.status).to.equal(302)
    expect(response.headers.location).to.match(/loginFailed=true/)
  },

  'GET /login/extension sends a signed-in user to the Google account chooser, then shows the approval page': async () => {
    const linkQuery = (codeChallenge: string) => ({
      extensionId: ALLOWED_EXTENSION_ID,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      state: 'extension-state',
      redirect_uri: ALLOWED_REDIRECT_URI,
    })
    const { app } = buildAppWithSession({ userId: 42 }, { google: true })

    const first = await request(app).get('/api/auth/login/extension').query(linkQuery('choose-first'))
    expect(first.status).to.equal(302)
    expect(first.headers.location).to.equal('https://fomoplayer.com/api/auth/login/extension/google')

    await withPatchedPassportAuthenticate((strategy: string, handler: (...args: unknown[]) => unknown) => (req: express.Request, res: express.Response) =>
      handler(null, { id: 42 }, {
        state: {
          returnToExtension: true,
          extensionId: ALLOWED_EXTENSION_ID,
          extensionCodeChallenge: 'choose-first',
          extensionCodeChallengeMethod: 'S256',
          extensionState: 'extension-state',
          extensionRedirectUri: ALLOWED_REDIRECT_URI,
        },
      }),
    async () => request(app).get('/api/auth/login/google/return').query({ code: 'oidc-code', state: 'opaque-state' }))

    const afterChoice = await request(app).get('/api/auth/login/extension').query(linkQuery('choose-first'))
    expect(afterChoice.status).to.equal(200)
    expect(afterChoice.text).to.include('Grant extension access?')
  },

  'GET /login/extension goes straight to the approval page on a backend without Google sign-in': async () => {
    const { app } = buildAppWithSession({ userId: 42 })
    const response = await request(app).get('/api/auth/login/extension').query({
      extensionId: ALLOWED_EXTENSION_ID,
      code_challenge: 'no-google',
      code_challenge_method: 'S256',
      state: 'extension-state',
      redirect_uri: ALLOWED_REDIRECT_URI,
    })
    expect(response.status).to.equal(200)
    expect(response.text).to.include('Grant extension access?')
  },
})
