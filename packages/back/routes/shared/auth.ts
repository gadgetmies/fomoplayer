import type { NextFunction, Request, Response } from 'express'
import config = require('../../config.js')
import account = require('../../db/account.js')

// What passport leaves on `req.user` and the session for the admin check.
interface AdminCheckRequest {
  user?: { oidcSubjects?: string[]; oidcIdentity?: { subject?: string } }
  session?: { isActionsAdmin?: boolean }
}

const adminUserSubs = (process.env.ADMIN_USER_SUBS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

export const ensureAuthenticated = (req: Request, res: Response, next: NextFunction) => {
  return req.isAuthenticated() ? next() : res.status(401).end()
}

// Admin is granted to users whose OIDC subject is listed in ADMIN_USER_SUBS, or
// (preview only) to the GitHub Actions bot whose verified sub matched the
// configured admin sub at login. Subjects come from the user's stored OIDC
// identities (req.user.oidcSubjects) plus the identity of the current login.
export const isAdmin = (req: Request) => {
  const { user, session } = req as unknown as AdminCheckRequest
  const subjects = [
    ...(user?.oidcSubjects ?? []),
    ...(user?.oidcIdentity?.subject ? [user.oidcIdentity.subject] : []),
  ]
  const grantedBySub = subjects.some((sub) => adminUserSubs.includes(sub))
  // The Actions bot admin session flag is only ever set by /login/actions,
  // which is only registered in preview envs; re-check isPreviewEnv here as
  // defence-in-depth so it can never grant admin in production.
  const grantedByActionsBot = config.isPreviewEnv === true && session?.isActionsAdmin === true
  return grantedBySub || grantedByActionsBot
}

// Resolve admin status from a user id (the mint paths have no Express `req` to
// feed `isAdmin`). Loads the account's stored OIDC subjects and checks them
// against the same ADMIN_USER_SUBS rule used at request time.
export const isAdminUserId = async (userId: number | string) => {
  const { oidcSubjects = [] } = await account.findByUserId(userId as number)
  return oidcSubjects.some((sub: string) => adminUserSubs.includes(sub))
}

export const ensureIsAdmin = (req: Request, res: Response, next: NextFunction) => {
  if (isAdmin(req)) {
    next()
  } else {
    res.status(403).send({ error: 'Access denied' })
  }
}
