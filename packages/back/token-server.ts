import type { JWTPayload, CryptoKey, KeyObject } from 'jose'

type Jose = typeof import('jose')
type RemoteJwks = ReturnType<Jose['createRemoteJWKSet']>
type SigningKey = CryptoKey | KeyObject | Uint8Array | RemoteJwks

const googleOidcIssuers = ['accounts.google.com', 'https://accounts.google.com']

let joseModulePromise: Promise<Jose> | undefined
let googleJwks: RemoteJwks | undefined
const internalRemoteJwks = new Map<string, RemoteJwks>()
const internalPrivateKeyCache = new Map<string, CryptoKey | KeyObject>()
const internalPublicKeyCache = new Map<string, CryptoKey | KeyObject>()

const getJose = async () => {
  if (!joseModulePromise) {
    joseModulePromise = import('jose')
  }
  return await joseModulePromise
}

const getGoogleJwks = async () => {
  if (!googleJwks) {
    const { createRemoteJWKSet } = await getJose()
    googleJwks = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))
  }
  return googleJwks
}

const getSecret = (secret: string) => new TextEncoder().encode(secret)

const getInternalRemoteJwks = async (jwksUrl: string) => {
  if (!internalRemoteJwks.has(jwksUrl)) {
    const { createRemoteJWKSet } = await getJose()
    internalRemoteJwks.set(jwksUrl, createRemoteJWKSet(new URL(jwksUrl)))
  }
  return internalRemoteJwks.get(jwksUrl) as RemoteJwks
}

const getInternalPrivateKey = async (privateKey: string) => {
  if (!internalPrivateKeyCache.has(privateKey)) {
    const { importPKCS8 } = await getJose()
    internalPrivateKeyCache.set(privateKey, await importPKCS8(privateKey, 'RS256'))
  }
  return internalPrivateKeyCache.get(privateKey) as CryptoKey | KeyObject
}

const getInternalPublicKey = async (publicKey: string) => {
  if (!internalPublicKeyCache.has(publicKey)) {
    const { importSPKI } = await getJose()
    internalPublicKeyCache.set(publicKey, await importSPKI(publicKey, 'RS256'))
  }
  return internalPublicKeyCache.get(publicKey) as CryptoKey | KeyObject
}

export const issueInternalToken = async ({
  secret,
  privateKey,
  keyId,
  issuer,
  audience,
  subject,
  expiresInSeconds,
  payload = {},
}: {
  secret?: string
  privateKey?: string
  keyId?: string
  issuer: string
  audience: string
  subject: string
  expiresInSeconds: number
  payload?: JWTPayload
}) => {
  const { SignJWT } = await getJose()
  const now = Math.floor(Date.now() / 1000)
  const signedToken = new SignJWT(payload)
    .setIssuer(issuer)
    .setAudience(audience)
    .setSubject(subject)
    .setIssuedAt(now)
    .setExpirationTime(now + expiresInSeconds)

  if (privateKey) {
    signedToken.setProtectedHeader({ alg: 'RS256', typ: 'JWT', ...(keyId ? { kid: keyId } : {}) })
    return await signedToken.sign(await getInternalPrivateKey(privateKey))
  }

  if (!secret) {
    throw new Error('Internal token signing key is not configured')
  }

  signedToken.setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
  return await signedToken.sign(getSecret(secret))
}

export const verifyInternalToken = async ({
  token,
  secret,
  publicKey,
  jwksUrl,
  issuer,
  audience,
}: {
  token: string
  secret?: string
  publicKey?: string
  jwksUrl?: string
  issuer?: string
  audience?: string
}) => {
  const { jwtVerify } = await getJose()
  let key: SigningKey
  let algorithms: string[]
  if (secret) {
    key = getSecret(secret)
    algorithms = ['HS256']
  } else if (publicKey) {
    key = await getInternalPublicKey(publicKey)
    algorithms = ['RS256']
  } else if (jwksUrl) {
    key = await getInternalRemoteJwks(jwksUrl)
    algorithms = ['RS256']
  } else {
    throw new Error('Internal token verification key is not configured')
  }

  const { payload } = await jwtVerify(token, key as Parameters<Jose['jwtVerify']>[1], { issuer, audience, algorithms })
  return payload
}

export const verifyGoogleIdToken = async ({ id_token, googleClientId }: { id_token: string; googleClientId?: string }) => {
  const { jwtVerify } = await getJose()
  const { payload } = await jwtVerify(id_token, await getGoogleJwks(), {
    issuer: googleOidcIssuers,
    audience: googleClientId,
  })
  return payload
}

export const getInternalPublicJwk = async ({ publicKey, keyId }: { publicKey?: string; keyId?: string }) => {
  if (!publicKey) {
    return undefined
  }
  const { exportJWK } = await getJose()
  const jwk = await exportJWK(await getInternalPublicKey(publicKey))
  return {
    ...jwk,
    use: 'sig',
    alg: 'RS256',
    ...(keyId ? { kid: keyId } : {}),
  }
}

