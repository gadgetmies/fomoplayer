import assert = require('assert')
import { test } from 'cascade-test'

import { runRadiatorQuery } from '../../../jobs/radiator/run-query'

const rows = (count: number) => Array.from({ length: count }, (_, i) => ({ i }))

test({
  'stores the rows of a query within the limit': async () => {
    const result = await runRadiatorQuery('SELECT', { queryRows: async () => rows(3), maxRows: 3 })
    assert.deepStrictEqual(result, { result: rows(3), success: true })
  },
  'fails a query returning more rows than the limit without storing them': async () => {
    const result = await runRadiatorQuery('SELECT', { queryRows: async () => rows(4), maxRows: 3 })
    assert.strictEqual(result.success, false)
    assert.match((result.result as { error: string }).error, /returned 4 rows, more than the 3/)
  },
  'fails a query that throws': async () => {
    const result = await runRadiatorQuery('SELECT', {
      queryRows: async () => {
        throw new Error('boom')
      },
    })
    assert.strictEqual(result.success, false)
  },
})
