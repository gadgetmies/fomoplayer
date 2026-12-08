import type { Request } from 'express'

export const getRequestOrigin = (req: Pick<Request, 'get' | 'protocol'>) => {
  const forwardedProto = req.get('x-forwarded-proto')
  const protocol = forwardedProto ? forwardedProto.split(',')[0].trim() : req.protocol
  const host = req.get('x-forwarded-host') || req.get('host')
  return `${protocol}://${host}`
}

export const parseReturnUrl = (returnUrl?: string | null) => {
  if (!returnUrl) {
    return undefined
  }

  try {
    return new URL(returnUrl)
  } catch (_) {
    return undefined
  }
}

export const isAllowedReturnUrl = (
  returnUrl: string | null | undefined,
  allowedOrigins: string[],
  allowedOriginRegexes: RegExp[],
) => {
  const parsed = parseReturnUrl(returnUrl)
  if (!parsed) {
    return false
  }

  if (allowedOrigins.includes(parsed.origin)) {
    return true
  }

  return allowedOriginRegexes.some((regex) => regex.test(parsed.origin))
}

export const consumeInviteCode = async (
  inviteCode: string,
  deleteInviteCode: (inviteCode: string) => Promise<number> | number,
) => {
  const deleteCount = await deleteInviteCode(inviteCode)
  if (deleteCount === 1) {
    return true
  }
  if (deleteCount === 0) {
    return false
  }
  throw new Error('Consumed more than one invite code')
}

export const evaluateSignUpPolicy = async ({
  inviteCode,
  queryAccountCount,
  maxAccountCount,
  deleteInviteCode,
}: {
  inviteCode?: string | null
  queryAccountCount: () => Promise<number> | number
  maxAccountCount: number
  deleteInviteCode: (inviteCode: string) => Promise<number> | number
}): Promise<{ allowed: true } | { allowed: false; error: string }> => {
  const signUpAvailable = (await queryAccountCount()) <= maxAccountCount
  if (signUpAvailable) {
    return { allowed: true }
  }

  if (!inviteCode) {
    return { allowed: false, error: 'sign_up_not_available' }
  }

  const inviteCodeConsumed = await consumeInviteCode(inviteCode, deleteInviteCode)
  if (!inviteCodeConsumed) {
    return { allowed: false, error: 'invalid_invite_code' }
  }

  return { allowed: true }
}

export const isGoogleSubAllowed = ({
  isPreviewEnv,
  previewAllowedGoogleSubs,
  googleSub,
}: {
  isPreviewEnv?: boolean
  previewAllowedGoogleSubs: string[]
  googleSub?: string | null
}) => {
  if (!isPreviewEnv) {
    return true
  }

  if (!googleSub) {
    return false
  }

  return previewAllowedGoogleSubs.includes(googleSub)
}

