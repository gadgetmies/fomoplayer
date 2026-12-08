// passport-openidconnect ships no type declarations (and has no @types package).
// Only the part passport-setup.ts uses is declared.
declare module 'passport-openidconnect' {
  import type { Request } from 'express'
  import passport = require('passport')

  interface StrategyOptions {
    issuer: string
    clientID: string
    clientSecret: string
    authorizationURL: string
    tokenURL: string
    callbackURL: string
    passReqToCallback: true
    // The state store has `store`/`verify` methods; see routes/shared/oidc-state-store.
    store?: unknown
    [option: string]: unknown
  }

  type VerifyCallback = (error: unknown, user?: unknown, info?: unknown) => void

  class Strategy implements passport.Strategy {
    name: string
    constructor(
      options: StrategyOptions,
      verify: (
        req: Request,
        issuer: string,
        profile: { id?: string; [key: string]: unknown },
        done: VerifyCallback,
      ) => void,
    )
    authenticate(req: Request, options?: unknown): void
  }
}
