import assert = require('assert')
import express = require('express')
import request = require('supertest')
import { test } from 'cascade-test'
import publicRoutes = require('../../../../routes/public')

const { createPublicRouter } = publicRoutes
type PublicRouterOptions = NonNullable<Parameters<typeof createPublicRouter>[0]>

// The tests pass only the config fields the route reads.
const createApp = ({ config, queryAccountCount }: { config: unknown; queryAccountCount: unknown }) => {
  const app = express()
  app.use('/api', createPublicRouter({ config, queryAccountCount } as PublicRouterOptions))
  return app
}

test({
  'sign-up-available does not query DB in preview mode': async () => {
    let accountCountCalled = false
    const app = createApp({
      config: {
        frontendURL: 'https://fomoplayer.com',
        maxAccountCount: 10,
        isPreviewEnv: true,
      },
      queryAccountCount: async () => {
        accountCountCalled = true
        return 0
      },
    })

    const response = await request(app).get('/api/sign-up-available')
    assert.strictEqual(response.status, 200)
    assert.deepStrictEqual(response.body, { available: false })
    assert.strictEqual(accountCountCalled, false)
  },
})

