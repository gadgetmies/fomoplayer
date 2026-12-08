// What passport-setup.js puts on `req.user` (from `account.findByUserId` in db/account.js, plus the OIDC
// identity of the current login) and on `req.session` (set by the CLI/extension login flows in routes/auth.js).
import 'express-session'

declare global {
  namespace Express {
    interface User {
      id: number
      details?: unknown
      oidcSubjects?: string[]
      oidcIdentity?: { issuer: string; subject: string }
    }
  }
}

declare module 'express-session' {
  interface SessionData {
    inviteCode?: string
    isActionsAdmin?: boolean
    cliAccountChosenFor?: string
    cliCallbackPort?: number
    cliCodeChallenge?: string
    cliCodeChallengeMethod?: string
    cliState?: string
    extensionAccountChosenFor?: string
    extensionCodeChallenge?: string
    extensionCodeChallengeMethod?: string
    extensionId?: string
    extensionRedirectUri?: string
    extensionState?: string
  }
}
