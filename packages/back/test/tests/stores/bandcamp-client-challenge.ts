/**
 * Bandcamp sits behind Fastly, which since 2026-10-30 answers requests that
 * carry Node's default User-Agent (or a spoofed browser one) from datacenter
 * addresses with an HTTP 200 "Client Challenge" page instead of the real page.
 * Parsed as a normal page it looks like an artist with no releases. These tests
 * drive the real bandcamp-api module through a stubbed global fetch and check
 * that (1) every request identifies the client with a descriptive User-Agent
 * and (2) a challenge page is treated like a rate limit so the fetch loop backs
 * off instead of silently storing nothing.
 */
import assert = require('assert')
import fs = require('fs')
import path = require('path')
import { test } from 'cascade-test'

import bandcampApi = require('../../../routes/stores/bandcamp/bandcamp-api')
const { isChallengePage, userAgent, resetRateLimit, resetReleaseIndex, isRateLimited, suspensionMs } = bandcampApi.static

const fixture = (name: string) => fs.readFileSync(path.join(__dirname, '..', '..', 'fixtures', 'bandcamp', name), 'utf8')
const challengeHtml = fixture('bandcamp-client-challenge.html')
const artistHtml = fixture('bandcamp-artist-page.html')
import releaseJson = require('fomoplayer_shared/interceptors/fixtures/bandcamp-tralbum-the-resonance-vi.json')

// bandcamp-api resolves the global fetch at call time, so a stub installed for
// the duration of one test observes exactly the request the module makes.
const withFetch = async <T>(impl: (url: string, init?: RequestInit) => Promise<Response>, fn: () => Promise<T>) => {
  const original = global.fetch
  global.fetch = impl as typeof fetch
  try {
    return await fn()
  } finally {
    global.fetch = original
  }
}

const htmlResponse = (html: string) =>
  new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })
const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

const recordingFetch = (respond: (url: string) => Response) => {
  const requests: { url: string; userAgent: string | null }[] = []
  const impl = async (url: string, init: RequestInit = {}) => {
    requests.push({ url, userAgent: new Headers(init.headers || {}).get('user-agent') })
    return respond(url)
  }
  return { impl, requests }
}

test({
  'isChallengePage recognises the Fastly challenge page and not a real page': () => {
    assert.strictEqual(isChallengePage(challengeHtml), true)
    assert.strictEqual(isChallengePage(artistHtml), false)
    assert.strictEqual(isChallengePage(''), false)
  },

  'the configured User-Agent is descriptive and does not name the product': () => {
    assert.ok(typeof userAgent === 'string' && userAgent.length > 0)
    assert.notStrictEqual(userAgent, 'node')
    assert.doesNotMatch(userAgent, /mozilla|chrome|safari|firefox/i, 'must not impersonate a browser')
    assert.doesNotMatch(userAgent, /fomo/i, 'must not name the product')
  },

  'artist page and release detail requests carry the User-Agent': async () => {
    resetRateLimit()
    resetReleaseIndex()
    // The artist page lists the release ids, so the release itself is fetched
    // from the JSON endpoint rather than scraped.
    const { impl, requests } = recordingFetch((url: string) =>
      url.includes('tralbum_details') ? jsonResponse(releaseJson) : htmlResponse(artistHtml),
    )
    await withFetch(impl, async () => {
      const { releaseUrls } = await bandcampApi.getArtistAsync('https://noisia.bandcamp.com')
      assert.ok(releaseUrls.length > 0, 'the stubbed artist page should still parse normally')
      const release = await bandcampApi.getReleaseAsync(releaseUrls[0])
      assert.strictEqual(release.trackinfo.length, releaseJson.tracks.length)
    })
    assert.deepStrictEqual(
      requests.map(({ url }) => url),
      ['https://noisia.bandcamp.com/music', 'https://bandcamp.com/api/mobile/24/tralbum_details'],
    )
    for (const { url, userAgent: sent } of requests) {
      assert.strictEqual(sent, userAgent, `request to ${url} must send the configured User-Agent`)
    }
  },

  'search and discover API requests carry the User-Agent': async () => {
    resetRateLimit()
    const { impl, requests } = recordingFetch((url: string) =>
      url.includes('autocomplete_elastic') ? jsonResponse({ auto: { results: [] } }) : jsonResponse({ results: [] }),
    )
    await withFetch(impl, async () => {
      await bandcampApi.getSearchResultsAsync('noisia')
      await bandcampApi.getTagReleasesAsync({ genre: 'electronic' })
    })
    assert.strictEqual(requests.length, 2)
    for (const { url, userAgent: sent } of requests) {
      assert.strictEqual(sent, userAgent, `request to ${url} must send the configured User-Agent`)
    }
  },

  'a challenge page is reported as a rate limit and suspends further requests': async () => {
    resetRateLimit()
    const { impl, requests } = recordingFetch(() => htmlResponse(challengeHtml))
    try {
      await withFetch(impl, async () => {
        await assert.rejects(bandcampApi.getArtistAsync('https://noisia.bandcamp.com'), (e: any) => {
          assert.strictEqual(e.isRateLimit, true, 'challenge must be surfaced as a rate limit')
          assert.strictEqual(e.isChallenge, true)
          assert.match(e.message, /challenge/i)
          assert.ok(e.retryAfter instanceof Date && e.retryAfter > Date.now())
          return true
        })
        assert.strictEqual(isRateLimited(), true)
        // While paused, requests fail fast with a quiet error that callers
        // pass on without logging the rate limit again.
        await assert.rejects(
          bandcampApi.getReleaseAsync('https://noisia.bandcamp.com/album/x'),
          (e: any) => e.isRateLimit === true && e.isSuspended === true && e.retryAfter instanceof Date,
        )
      })
      assert.strictEqual(requests.length, 1, 'suspended requests must not reach fetch')
    } finally {
      resetRateLimit()
    }
  },

  'the pause doubles for each rate limit in a row, up to two hours': () => {
    const minutes = (n: number) => suspensionMs(n) / 60000
    assert.deepStrictEqual([1, 2, 3, 4, 5, 6].map(minutes), [10, 20, 40, 80, 120, 120])
  },

  'a rate limit on a followed page propagates instead of ending the fetch quietly': async () => {
    // Swallowing it made the job mark the page updated without fetching it.
    resetRateLimit()
    resetReleaseIndex()
    const bandcampLogic = require('../../../routes/stores/bandcamp/logic')
    const { impl } = recordingFetch(() => htmlResponse(challengeHtml))
    try {
      await withFetch(impl, async () => {
        const generator = bandcampLogic.getArtistTracks({ url: 'https://noisia.bandcamp.com' })
        await assert.rejects(generator.next(), (e: any) => e.isRateLimit === true)
      })
    } finally {
      resetRateLimit()
    }
  },
})
