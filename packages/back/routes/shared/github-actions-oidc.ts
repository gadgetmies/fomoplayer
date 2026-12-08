import jwksRsa = require('jwks-rsa')
import jwt = require('jsonwebtoken')

export const GITHUB_ACTIONS_ISSUER = 'https://token.actions.githubusercontent.com'
// GitHub Actions OIDC publishes its JWKS at /.well-known/jwks (no `.json`
// suffix). The discovery doc at
// https://token.actions.githubusercontent.com/.well-known/openid-configuration
// declares this; the .json URL returns 404 and surfaces here as
// `JwksError: Not Found`.
export const GITHUB_ACTIONS_JWKS_URI = `${GITHUB_ACTIONS_ISSUER}/.well-known/jwks`

const defaultJwksClient = jwksRsa({
  cache: true,
  rateLimit: true,
  jwksRequestsPerMinute: 5,
  jwksUri: GITHUB_ACTIONS_JWKS_URI,
})

const extractUnverifiedClaims = (token: string) => {
  try {
    const decoded = jwt.decode(token, { complete: true })
    if (!decoded || typeof decoded !== 'object') return null
    const payload = decoded.payload && typeof decoded.payload === 'object' ? decoded.payload : {}
    const header: { alg?: string } = decoded.header && typeof decoded.header === 'object' ? decoded.header : {}
    return {
      iss: payload.iss ?? null,
      aud: payload.aud ?? null,
      sub: payload.sub ?? null,
      repository: payload.repository ?? null,
      exp: payload.exp ?? null,
      alg: header.alg ?? null,
    }
  } catch {
    return null
  }
}

interface VerifyActionsTokenArgs {
  token?: string
  audience?: string
  allowedRepo?: string
  logger?: { warn?: (payload: object) => unknown }
}

export const createVerifyActionsToken = ({ jwksClient = defaultJwksClient }: { jwksClient?: jwksRsa.JwksClient } = {}) =>
  ({ token, audience, allowedRepo, logger }: VerifyActionsTokenArgs = {}) =>
    new Promise<jwt.JwtPayload | null>((resolve) => {
      const safeWarn = (reason: string, detail?: object) => {
        const payload = {
          reason,
          expectedAudience: audience ?? null,
          expectedRepo: allowedRepo ?? null,
          issuer: GITHUB_ACTIONS_ISSUER,
          ...detail,
        }
        try {
          console.warn(`[verifyActionsToken] ${JSON.stringify(payload)}`)
        } catch {
          /* never let logging break verification */
        }
        if (typeof logger?.warn === 'function') logger.warn(payload)
      }

      if (!token || !audience || !allowedRepo) {
        const missing: string[] = []
        if (!token) missing.push('token')
        if (!audience) missing.push('audience')
        if (!allowedRepo) missing.push('allowedRepo')
        safeWarn('verifier-input-missing', { missing })
        return resolve(null)
      }

      let jwksFetchFailedWarned = false
      const getSigningKey: jwt.GetPublicKeyOrSecret = (header, callback) => {
        jwksClient.getSigningKey(header.kid, (err, key) => {
          if (err) {
            safeWarn('jwks-key-fetch-failed', {
              kid: header?.kid ?? null,
              errorName: err.name ?? null,
              errorMessage: err.message ?? null,
            })
            jwksFetchFailedWarned = true
            return callback(err)
          }
          callback(null, key!.getPublicKey())
        })
      }

      jwt.verify(
        token,
        getSigningKey,
        { issuer: GITHUB_ACTIONS_ISSUER, audience, algorithms: ['RS256'] },
        (err, payload) => {
          if (err || !payload || typeof payload !== 'object') {
            if (!jwksFetchFailedWarned) {
              safeWarn('signature-or-claim-verification-failed', {
                jwtErrorName: err?.name ?? null,
                jwtErrorMessage: err?.message ?? null,
                unverifiedClaims: extractUnverifiedClaims(token),
              })
            }
            return resolve(null)
          }
          if (payload.repository !== allowedRepo) {
            safeWarn('repository-claim-mismatch', {
              observedRepo: payload.repository ?? null,
            })
            return resolve(null)
          }
          resolve(payload)
        },
      )
    })

export const verifyActionsToken = createVerifyActionsToken()
