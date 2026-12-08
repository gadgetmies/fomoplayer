import assert = require('assert')
import fs = require('fs')
import path = require('path')
import { test } from 'cascade-test'

import bandcampApi = require('../../../routes/stores/bandcamp/bandcamp-api')
const { resetRateLimit, resetReleaseIndex, isRateLimited } = bandcampApi.static

const CHALLENGE_PAGE = fs.readFileSync(
  path.join(__dirname, '..', '..', 'fixtures', 'bandcamp', 'bandcamp-client-challenge.html'),
  'utf8',
)
const htmlResponse = (html: string) =>
  new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })

// Runs fn with fetch answering every request with the page, and counts the requests that reach it.
const withPage = async (html: string, fn: (requestCount: () => number) => Promise<void>) => {
  const original = global.fetch
  let requests = 0
  global.fetch = async () => {
    requests++
    return htmlResponse(html)
  }
  resetRateLimit()
  try {
    await fn(() => requests)
  } finally {
    global.fetch = original
    resetRateLimit()
  }
}

// A release page that is neither a challenge nor a real release (here a page with no data-tralbum) used to crash
// with "Cannot read properties of null (reading 'getAttribute')". The release is not listed on the stubbed /music
// page, so fetchRelease falls back to scraping the release page itself.
const NOT_A_RELEASE_PAGE = '<!DOCTYPE html><html><head><title>Something else</title></head><body></body></html>'

test({
  'a release page without release data fails with an error naming the missing element': async () => {
    resetRateLimit()
    resetReleaseIndex()
    const original = global.fetch
    global.fetch = async () =>
      new Response(NOT_A_RELEASE_PAGE, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })
    try {
      await assert.rejects(bandcampApi.getReleaseAsync('https://example.bandcamp.com/album/x'), (e: any) => {
        assert.match(e.message, /^No element matching \[data-tralbum\] on page "Something else"$/)
        return true
      })
    } finally {
      global.fetch = original
      resetRateLimit()
      resetReleaseIndex()
    }
  },

  'a search answered with the challenge page pauses Bandcamp requests': () =>
    withPage(CHALLENGE_PAGE, async () => {
      await assert.rejects(bandcampApi.getSearchResultsAsync('noisia'), (e: any) => {
        assert.strictEqual(e.isRateLimit, true)
        assert.strictEqual(e.isChallenge, true)
        return true
      })
      assert.strictEqual(isRateLimited(), true)
    }),

  'a search while requests are paused does not reach Bandcamp': () =>
    withPage(CHALLENGE_PAGE, async (requestCount: () => number) => {
      await bandcampApi.getArtistAsync('https://noisia.bandcamp.com').catch(() => {})
      await assert.rejects(bandcampApi.getSearchResultsAsync('noisia'), (e: any) => e.isSuspended === true)
      assert.strictEqual(requestCount(), 1)
    }),

  'a pause started by a challenge page is not called a rate limit': () =>
    withPage(CHALLENGE_PAGE, async () => {
      await assert.rejects(bandcampApi.getArtistAsync('https://noisia.bandcamp.com'), (e: any) => {
        assert.match(e.message, /^Bandcamp served a client challenge page; requests paused until /)
        return true
      })
      await assert.rejects(bandcampApi.getArtistAsync('https://noisia.bandcamp.com'), (e: any) => {
        assert.match(e.message, /^Bandcamp requests are paused until \S+ \(Bandcamp served a client challenge page\)$/)
        return true
      })
    }),

  'a pause started by a 429 is called a rate limit': async () => {
    const original = global.fetch
    global.fetch = async () => new Response('Too Many Requests', { status: 429 })
    resetRateLimit()
    try {
      await assert.rejects(bandcampApi.getArtistAsync('https://noisia.bandcamp.com'), (e: any) => {
        assert.match(e.message, /^Bandcamp rate limited \(HTTP 429\); requests paused until /)
        return true
      })
      await assert.rejects(bandcampApi.getArtistAsync('https://noisia.bandcamp.com'), (e: any) => {
        assert.match(e.message, /\(Bandcamp rate limited \(HTTP 429\)\)$/)
        return true
      })
    } finally {
      global.fetch = original
      resetRateLimit()
    }
  },
})
