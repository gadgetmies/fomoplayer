'use strict'

// Requests are answered with a 503 when they run past the request timeout. The cart similarity search
// ("Find similar" on a cart) reads a large index from disk when the database cache is cold and gets a longer limit.

import assert = require('assert')
import { test } from 'cascade-test'
import express = require('express')
import supertest = require('supertest')

import { createRequestTimeout } from '../../../routes/shared/request-timeout'

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const CART_UUID = '41196143-6a17-4150-b5e3-e5de35766505'

const slowApp = () => {
  const app = express()
  app.use(createRequestTimeout({ defaultTimeout: '50ms', cartSearchTimeout: '400ms' }))
  app.get('/api/tracks', async (req, res) => {
    await delay(150)
    if (!req.timedout) res.send({ ok: true })
  })
  return app
}

test({
  'a cart similarity search slower than the default limit succeeds': async () => {
    const res = await supertest(slowApp())
      .get('/api/tracks')
      .query({ q: `cart:~${CART_UUID}`, store: 'beatport' })
    assert.strictEqual(res.status, 200)
  },

  'a cart similarity search combined with other terms gets the longer limit': async () => {
    const res = await supertest(slowApp())
      .get('/api/tracks')
      .query({ q: `genre:house cart:~${CART_UUID}` })
    assert.strictEqual(res.status, 200)
  },

  'other track searches keep the default limit': async () => {
    const res = await supertest(slowApp()).get('/api/tracks').query({ q: 'house' })
    assert.strictEqual(res.status, 503)
  },

  'a cart term outside the track search keeps the default limit': async () => {
    const res = await supertest(slowApp())
      .get('/api/other')
      .query({ q: `cart:~${CART_UUID}` })
    assert.notStrictEqual(res.status, 200)
  },
})
