import { expect } from 'chai'
import express = require('express')
import request = require('supertest')
import { test } from 'cascade-test'
import authRoutes = require('../../../../routes/auth')

const { createAuthRouter } = authRoutes
// The tests hand the router partial fakes (config, token server, stores), so they are typed loosely and
// cast to the router's real option type where they are passed in.
type AuthRouterOptions = NonNullable<Parameters<typeof createAuthRouter>[0]>

const FRONTEND_URL = 'https://preview.fomoplayer.com'
const API_ORIGIN = 'https://preview-pr-1.up.railway.app'
const ALLOWED_REPO = 'owner/fomoplayer'
const NON_ADMIN_SUB = 'repo:owner/fomoplayer:pull_request'
const ADMIN_SUB = 'repo:owner/fomoplayer:environment:preview-admin'

interface PreviewConfig {
  frontendURL: string
  apiOrigin: string
  allowedOrigins: never[]
  allowedOriginRegexes: never[]
  oidcHandoffUrl: undefined
  oidcHandoffAuthorityOrigin: undefined
  oidcHandoffSecret: undefined
  maxAccountCount: number
  isPreviewEnv: boolean
  githubActionsOidcRepo: string | undefined
  githubActionsOidcAdminSub: string | undefined
}

const previewConfig: PreviewConfig = {
  frontendURL: FRONTEND_URL,
  apiOrigin: API_ORIGIN,
  allowedOrigins: [],
  allowedOriginRegexes: [],
  oidcHandoffUrl: undefined,
  oidcHandoffAuthorityOrigin: undefined,
  oidcHandoffSecret: undefined,
  maxAccountCount: 5,
  isPreviewEnv: true,
  githubActionsOidcRepo: ALLOWED_REPO,
  githubActionsOidcAdminSub: ADMIN_SUB,
}

const mockAccount = (userId = 42) => ({
  findOrCreateByIdentifier: async (_issuer?: string, _subject?: string) => ({ id: userId }),
  findByIdentifier: async () => null,
  findByUserId: async () => ({ id: userId }),
})

const createRecordingLogger = () => {
  const entries: Array<{ level: string; args: unknown[] }> = []
  const record =
    (level: string) =>
    (...args: unknown[]) =>
      entries.push({ level, args })
  return {
    entries,
    warn: record('warn'),
    info: record('info'),
    error: record('error'),
    debug: record('debug'),
  }
}

interface ActionsTokenArgs {
  token: string
  audience: string
  allowedRepo: string
  logger: { warn: unknown }
}

const createApp = ({
  config = previewConfig,
  account = mockAccount(),
  verifyActionsTokenFn,
  logger,
}: {
  config?: PreviewConfig
  account?: { findOrCreateByIdentifier: (issuer: string, subject: string) => Promise<{ id: number }> }
  verifyActionsTokenFn?: (args: ActionsTokenArgs) => Promise<unknown>
  logger?: unknown
} = {}) => {
  const app = express()
  const sessions: Array<NonNullable<express.Request['session']>> = []
  app.use(express.json())
  app.use((req: express.Request, _: express.Response, next: express.NextFunction) => {
    req.session = {} as typeof req.session
    sessions.push(req.session)
    req.login = ((user: Express.User, cb: () => void) => {
      req.user = user
      cb()
    }) as typeof req.login
    next()
  })
  app.use(
    '/api/auth',
    createAuthRouter({ account, config, verifyActionsTokenFn, logger } as unknown as AuthRouterOptions),
  )
  return Object.assign(app, { lastSession: () => sessions[sessions.length - 1] })
}

const validPayload = (sub = NON_ADMIN_SUB) => ({
  repository: ALLOWED_REPO,
  iss: 'https://token.actions.githubusercontent.com',
  sub,
})

test({
  'POST /login/actions — valid token returns 204 and establishes session': async () => {
    const app = createApp({ verifyActionsTokenFn: async () => validPayload() })
    const response = await request(app).post('/api/auth/login/actions').send({ token: 'valid-actions-token' })
    expect(response.status).to.equal(204)
  },

  'POST /login/actions — invalid token returns 401': async () => {
    const app = createApp({ verifyActionsTokenFn: async () => null })
    const response = await request(app).post('/api/auth/login/actions').send({ token: 'tampered-token' })
    expect(response.status).to.equal(401)
  },

  'POST /login/actions — missing token body returns 400': async () => {
    const app = createApp({ verifyActionsTokenFn: async () => validPayload() })
    const response = await request(app).post('/api/auth/login/actions').send({})
    expect(response.status).to.equal(400)
  },

  'POST /login/actions — absent when isPreviewEnv is false': async () => {
    const app = createApp({
      config: { ...previewConfig, isPreviewEnv: false },
      verifyActionsTokenFn: async () => validPayload(),
    })
    const response = await request(app).post('/api/auth/login/actions').send({ token: 'valid-actions-token' })
    expect(response.status).to.equal(404)
  },

  'POST /login/actions — absent when githubActionsOidcRepo is not configured': async () => {
    const app = createApp({
      config: { ...previewConfig, githubActionsOidcRepo: undefined },
      verifyActionsTokenFn: async () => validPayload(),
    })
    const response = await request(app).post('/api/auth/login/actions').send({ token: 'valid-actions-token' })
    expect(response.status).to.equal(404)
  },

  'POST /login/actions — verifyActionsToken is called with apiOrigin as audience and configured repo': async () => {
    let capturedArgs: ActionsTokenArgs | undefined
    const app = createApp({
      verifyActionsTokenFn: async (args) => {
        capturedArgs = args
        return validPayload()
      },
    })
    await request(app).post('/api/auth/login/actions').send({ token: 'my-token' })
    expect(capturedArgs!.token).to.equal('my-token')
    expect(capturedArgs!.audience).to.equal(API_ORIGIN)
    expect(capturedArgs!.allowedRepo).to.equal(ALLOWED_REPO)
    expect(capturedArgs!.logger).to.exist
    expect(typeof capturedArgs!.logger.warn).to.equal('function')
  },

  'POST /login/actions — verifier rejection does not emit the old opaque warn at the route': async () => {
    const logger = createRecordingLogger()
    const app = createApp({
      verifyActionsTokenFn: async () => null,
      logger,
    })
    const response = await request(app).post('/api/auth/login/actions').send({ token: 'tampered-token' })
    expect(response.status).to.equal(401)
    const opaqueWarns = logger.entries
      .filter((entry) => entry.level === 'warn')
      .filter((entry) =>
        entry.args.some((arg: unknown) => typeof arg === 'string' && arg.includes('invalid or unauthorized')),
      )
    expect(opaqueWarns).to.have.length(0)
  },

  'POST /login/actions — uses findOrCreateByIdentifier with GitHub Actions issuer and the verified token sub':
    async () => {
      let capturedIssuer: string | undefined, capturedSubject: string | undefined
      const account = {
        findOrCreateByIdentifier: async (issuer: string, subject: string) => {
          capturedIssuer = issuer
          capturedSubject = subject
          return { id: 7 }
        },
      }
      const app = createApp({ account, verifyActionsTokenFn: async () => validPayload(NON_ADMIN_SUB) })
      await request(app).post('/api/auth/login/actions').send({ token: 'my-token' })
      expect(capturedIssuer).to.equal('token.actions.githubusercontent.com')
      expect(capturedSubject).to.equal(NON_ADMIN_SUB)
    },

  'POST /login/actions — token without a sub claim returns 401': async () => {
    const app = createApp({ verifyActionsTokenFn: async () => ({ repository: ALLOWED_REPO }) })
    const response = await request(app).post('/api/auth/login/actions').send({ token: 'no-sub-token' })
    expect(response.status).to.equal(401)
  },

  'POST /login/actions — grants admin session only for the configured admin sub': async () => {
    const app = createApp({ verifyActionsTokenFn: async () => validPayload(ADMIN_SUB) })
    const response = await request(app).post('/api/auth/login/actions').send({ token: 'admin-token' })
    expect(response.status).to.equal(204)
    expect(app.lastSession().isActionsAdmin).to.equal(true)
  },

  'POST /login/actions — does not grant admin for a non-admin sub': async () => {
    const app = createApp({ verifyActionsTokenFn: async () => validPayload(NON_ADMIN_SUB) })
    const response = await request(app).post('/api/auth/login/actions').send({ token: 'user-token' })
    expect(response.status).to.equal(204)
    expect(app.lastSession().isActionsAdmin).to.equal(false)
  },

  'POST /login/actions — does not grant admin when no admin sub is configured': async () => {
    const app = createApp({
      config: { ...previewConfig, githubActionsOidcAdminSub: undefined },
      // Even if a token presents the would-be admin sub, no config means no admin.
      verifyActionsTokenFn: async () => validPayload(ADMIN_SUB),
    })
    const response = await request(app).post('/api/auth/login/actions').send({ token: 'admin-token' })
    expect(response.status).to.equal(204)
    expect(app.lastSession().isActionsAdmin).to.equal(false)
  },
})
