import assert = require('assert')
import { test } from 'cascade-test'
import { isDatabaseResetAllowed as typedIsDatabaseResetAllowed } from '../../../routes/admin/database-reset-policy'

// The tests below pass values the typed signature rejects on purpose, to check the runtime behaviour.
const isDatabaseResetAllowed = typedIsDatabaseResetAllowed as (config?: Record<string, unknown>) => boolean

test({
  'isDatabaseResetAllowed': {
    'allows reset in a preview environment': () =>
      assert.strictEqual(isDatabaseResetAllowed({ isPreviewEnv: true }), true),
    // Preview runs with NODE_ENV=production (isProduction true) — the feature
    // must still be available there, gated only on isPreviewEnv.
    'allows reset in preview even when isProduction is true': () =>
      assert.strictEqual(isDatabaseResetAllowed({ isPreviewEnv: true, isProduction: true }), true),
    'denies reset when not a preview environment': () =>
      assert.strictEqual(isDatabaseResetAllowed({ isPreviewEnv: false, isProduction: true }), false),
    'denies reset when isPreviewEnv is unset': () => {
      assert.strictEqual(isDatabaseResetAllowed({}), false)
      assert.strictEqual(isDatabaseResetAllowed(), false)
    },
    'requires the strict boolean true (no truthy coercion)': () => {
      assert.strictEqual(isDatabaseResetAllowed({ isPreviewEnv: 'true' }), false)
      assert.strictEqual(isDatabaseResetAllowed({ isPreviewEnv: 1 }), false)
    },
  },
})
