'use strict'
import { randomUUID } from 'crypto'
import { createApiKey } from '../../db/api-key'
import { resolveTestUserId } from './test-user'

export const createTestApiKey = async () => {
  const userId = await resolveTestUserId()
  const raw = `fp_${randomUUID()}`
  await createApiKey(userId, raw, 'Test key')
  return { raw, userId }
}
