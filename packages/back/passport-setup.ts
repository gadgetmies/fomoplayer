'use strict'

import config = require('./config')
import passport = require('passport')
import account = require('./db/account')
import { Strategy as LocalStrategy } from 'passport-local'
import { Strategy as OpenIDStrategy } from 'passport-openidconnect'
import shared = require('fomoplayer_shared')
const logger = shared.logger(__filename)

const pgrm = shared.db.pg
import sql from 'sql-template-strings'
import { queryAccountCount } from './routes/db'
import { deleteInviteCode } from './db/account'
import { isGoogleSubAllowed } from './routes/shared/auth-flow'
import { StatelessStateStore } from './routes/shared/oidc-state-store'

export = function passportSetup() {
  if (process.env.NODE_ENV !== 'production') {
    const checkCredentials = async (username: string, password: string, done: (...args: any[]) => unknown) => {
      const result = await account.authenticate(username, password)
      if (result) {
        return done(null, result)
      } else {
        return done(null, false, { message: 'Incorrect username or password' })
      }
    }

    passport.use(new LocalStrategy(checkCredentials))
  }

  const googleOpenIDIssuer = 'accounts.google.com'
  const googleOidcConfigured = Boolean(config.googleClientId && config.googleClientSecret)
  if (!googleOidcConfigured) {
    logger.info('Google OIDC client credentials not configured; skipping OIDC strategy registration')
  } else {
    const stateStoreIssuer = config.apiOrigin || config.frontendURL || 'fomoplayer'
    passport.use(new OpenIDStrategy(
      {
        issuer: googleOpenIDIssuer,
        clientID: config.googleClientId as string,
        clientSecret: config.googleClientSecret as string,
        authorizationURL: 'https://accounts.google.com/o/oauth2/auth',
        tokenURL: 'https://www.googleapis.com/oauth2/v3/token',
        callbackURL: config.googleOidcApiRedirect || `${config.authApiURL || config.apiURL}/auth/login/google/return`,
        passReqToCallback: true,
        store: new StatelessStateStore({
          secret: config.sessionSecret as string,
          issuer: stateStoreIssuer,
        }),
      },
      async (req, issuer, profile, done) => {
        try {
          if (!profile || profile.id === undefined) {
            logger.error('OIDC profile id not returned by provider', { issuer, profile })
            return done(null, false, { message: 'OIDC profile id not returned' })
          }

          const normalizedIssuer = issuer.replace(/^https?:\/\//, '')
          const oidcIdentity = { issuer: normalizedIssuer, subject: profile.id }

          if (
            normalizedIssuer === googleOpenIDIssuer &&
            !isGoogleSubAllowed({
              isPreviewEnv: config.isPreviewEnv,
              previewAllowedGoogleSubs: config.previewAllowedGoogleSubs,
              googleSub: profile.id,
            })
          ) {
            logger.warn('Preview env: Google sub not in allowlist; rejecting login', { sub: profile.id })
            return done(null, false, { message: 'Account not allowed in preview environment' })
          }

          const inviteCode = (req.session as { inviteCode?: string } | undefined)?.inviteCode
          const accountCount = await queryAccountCount()
          const signUpAvailable = accountCount <= config.maxAccountCount
          let user: { id: number } | undefined = await account.findByIdentifier(normalizedIssuer, profile.id)

          if (!user) {
            if (!signUpAvailable) {
              if (!inviteCode) {
                logger.warn('OIDC sign-up denied: sign-up closed and no invite code', {
                  accountCount,
                  maxAccountCount: config.maxAccountCount,
                })
                return done(null, false, { message: 'Sign up is not available' })
              }
              const inviteCodeConsumed = await deleteInviteCode(inviteCode)
              if (!inviteCodeConsumed) {
                logger.warn('OIDC sign-up denied: invalid invite code')
                return done(null, false, { message: 'Invalid invite code' })
              }
            }

            user = await account.findOrCreateByIdentifier(normalizedIssuer, profile.id)
          }

          if (!user || user.id === undefined) {
            logger.error('OIDC verify: user lookup/create returned no usable user', { user })
            return done(null, false, { message: 'User lookup failed' })
          }

          done(null, { ...user, oidcIdentity })
          try {
            await pgrm.queryAsync(
              //language=PostgreSQL
              sql` -- open id login
UPDATE meta_account SET meta_account_last_login = NOW() WHERE meta_account_user_id = ${user.id}
`,
            )
          } catch (e) {
            logger.error('Failed to update last login timestamp after OIDC login', {
              errorMessage: (e as Error | undefined)?.message ?? String(e),
              stack: (e as Error | undefined)?.stack,
            })
          }
        } catch (e) {
          logger.error('Creating or fetching user for OIDC failed', {
            errorMessage: (e as Error | undefined)?.message ?? String(e),
            stack: (e as Error | undefined)?.stack,
          })
          done(e)
        }
      },
    ))
  }


  const { Strategy: CustomStrategy }: typeof import('passport-custom') = require('passport-custom')
  const { findApiKeyByRaw, touchApiKey }: typeof import('./db/api-key') = require('./db/api-key')
  const { apiKeyRateLimiter }: typeof import('./routes/shared/api-key-rate-limiter') = require('./routes/shared/api-key-rate-limiter')

  passport.use('api-key', new CustomStrategy(async (req, done) => {
    try {
      const authHeader = req.headers.authorization ?? ''
      if (!authHeader.startsWith('Bearer fp_')) return done(null, false)
      const rawKey = authHeader.slice(7)
      const keyRecord = await findApiKeyByRaw(rawKey)
      if (!keyRecord || keyRecord.api_key_revoked_at) return done(null, false)
      const rl = apiKeyRateLimiter.check(keyRecord.api_key_id, {
        perMinute: keyRecord.rate_limit_per_minute,
        perDay: keyRecord.rate_limit_per_day,
      })
      if (!rl.allowed) return done(null, false, { rateLimited: true, ...rl })
      touchApiKey(keyRecord.api_key_id).catch(() => {})
      let user: Awaited<ReturnType<typeof account.findByUserId>> | undefined
      try {
        user = await account.findByUserId(keyRecord.meta_account_user_id)
      } catch (e) {
        if ((e as Error).message && (e as Error).message.includes('User not found')) return done(null, false)
        throw e
      }
      return done(null, user ?? false)
    } catch (e) {
      return done(e)
    }
  }))

  if (config.internalAuthHandoffJwksUrl && config.internalAuthHandoffIssuer) {
    const { verifyInternalToken }: typeof import('./token-server') = require('./token-server')
    passport.use(
      'jwt-internal',
      new CustomStrategy(async (req, done) => {
        try {
          const authHeader = req.headers.authorization ?? ''
          if (!authHeader.startsWith('Bearer ')) return done(null, false)
          const token = authHeader.slice('Bearer '.length).trim()
          if (!token || token.startsWith('fp_')) return done(null, false)

          let payload: Awaited<ReturnType<typeof verifyInternalToken>>
          try {
            payload = await verifyInternalToken({
              token,
              publicKey: config.internalAuthHandoffPublicKey,
              jwksUrl: config.internalAuthHandoffPublicKey ? undefined : config.internalAuthHandoffJwksUrl,
              issuer: config.internalAuthHandoffIssuer,
              audience: config.internalAuthApiAudience,
            })
          } catch (e) {
            return done(null, false, { message: (e as Error | undefined)?.message ?? 'Invalid internal token' })
          }

          const subject = payload?.sub
          if (typeof subject !== 'string' || subject.length === 0) {
            return done(null, false, { message: 'Internal token missing sub' })
          }
          const userId = Number(subject)
          if (!Number.isInteger(userId)) return done(null, false, { message: 'Internal token sub is not numeric' })

          let user: Awaited<ReturnType<typeof account.findByUserId>> | undefined
          try {
            user = await account.findByUserId(userId)
          } catch (e) {
            if ((e as Error).message && (e as Error).message.includes('User not found')) return done(null, false)
            throw e
          }
          return done(null, user ?? false)
        } catch (e) {
          return done(e)
        }
      }),
    )
  }


  passport.serializeUser(async (userToSerialize, done) => {
    try {
      return done(null, (userToSerialize as { id: number }).id)
    } catch (e) {
      done(e)
    }
  })
  passport.deserializeUser(async (id, done) => {
    try {
      done(null, await account.findByUserId(id as number))
    } catch (e) {
      done(e)
    }
  })
}
