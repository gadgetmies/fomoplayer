import jwt = require('jsonwebtoken')
import { randomUUID } from 'crypto'

export const HANDOFF_TOKEN_TTL_SECONDS = 60
const HANDOFF_CLOCK_TOLERANCE_SECONDS = 5

export const mintHandoffToken = ({
  secret,
  issuer,
  audience,
  oidcIssuer,
  oidcSubject,
}: {
  secret?: string
  issuer?: string
  audience?: string
  oidcIssuer?: string
  oidcSubject?: string | number
}): { token: string; jti: string } => {
  if (!secret) throw new Error('Handoff secret is not configured')
  if (!oidcIssuer || !oidcSubject) throw new Error('OIDC identity is required to mint a handoff token')

  const jti = randomUUID()
  const token = jwt.sign(
    { sub: String(oidcSubject), oidcIssuer },
    secret,
    {
      jwtid: jti,
      issuer,
      audience,
      expiresIn: HANDOFF_TOKEN_TTL_SECONDS,
      algorithm: 'HS256',
    },
  )
  return { token, jti }
}


export const verifyHandoffToken = ({
  token,
  secret,
  issuer,
  audience,
}: {
  token?: string
  secret?: string
  issuer?: string
  audience?: string
}): (jwt.JwtPayload & { jti: string; sub: string; oidcIssuer: string; exp: number }) | null => {
  if (!token || !secret || !issuer || !audience) return null
  try {
    const payload: any = jwt.verify(token, secret, {
      algorithms: ['HS256'],
      issuer,
      audience,
      clockTolerance: HANDOFF_CLOCK_TOLERANCE_SECONDS,
    })
    if (!payload || !payload.jti || !payload.sub || !payload.oidcIssuer || !payload.exp) {
      return null
    }
    return payload
  } catch {
    return null
  }
}
