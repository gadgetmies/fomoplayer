// Browser steps shared by the local and preview similarity filters demo tests. The cart's "Find similar" and a
// track's "Find similar" (the address the player's button opens) both show Unheard only (ticked) and New artists only
// (unticked): unticking Unheard only brings back a heard track, ticking New artists only hides a track by an artist
// the user has bought from. Only the seeding differs per environment; these steps do not.

const { expect } = require('chai')
const { waitForWithTimeoutMessage } = require('./setup')
const { SEARCH_TIMEOUT, openCartAndFindSimilar } = require('./cart-similarity-steps')
const { HEARD_TITLE, KNOWN_NEW_TITLE, SEED_TITLE } = require('./similarity-filters-seed')

const pause = (page, ms = 800) => page.waitForTimeout(ms)

const rowTitles = (page) =>
  page.$$eval('.tracks-table tbody tr.track .title-cell', (cells) => cells.map((c) => c.textContent.trim()))

const waitForTitle = (page, title, shown, message) =>
  waitForWithTimeoutMessage(
    () =>
      page.waitForFunction(
        ({ title, shown }) =>
          Array.from(document.querySelectorAll('.tracks-table tbody tr.track .title-cell')).some((c) =>
            c.textContent.includes(title),
          ) === shown,
        { title, shown },
        { timeout: SEARCH_TIMEOUT },
      ),
    message,
  )

// Ticks or unticks a filter and waits for the list to change as expected.
const setFilter = async (page, testId, checked, { title, shown, message }) => {
  const box = page.locator(`[data-testid="${testId}"]`)
  expect(await box.isChecked(), `${testId} starts ${checked ? 'unticked' : 'ticked'}`).to.equal(!checked)
  await box.setChecked(checked)
  await waitForTitle(page, title, shown, message)
  await pause(page, 1500)
}

module.exports.openCartSearch = openCartAndFindSimilar

module.exports.openTrackSearch = async (page, seedTrack) => {
  await page.goto(`/search?q=${encodeURIComponent(`track:~${seedTrack.id}`)}&onlyNew=true`)
  await waitForWithTimeoutMessage(
    () => page.waitForSelector('[data-testid="similar-search-controls"]', { timeout: 20000 }),
    'Show the filters above the results of a track similarity search.',
  )
  await waitForTitle(page, 'fpcartsimdemo Near B2', true, `List tracks similar to ${SEED_TITLE}.`)
  await pause(page, 1500)
}

const assertDefaults = async (page, prefix) => {
  expect(await page.isChecked(`[data-testid="${prefix}-unheard-only"]`), 'Unheard only starts ticked').to.equal(true)
  expect(await page.isChecked(`[data-testid="${prefix}-new-only"]`), 'New artists only starts unticked').to.equal(false)
  const titles = await rowTitles(page)
  expect(
    titles.some((t) => t.includes(HEARD_TITLE)),
    'the heard track is left out',
  ).to.equal(false)
  expect(
    titles.some((t) => t.includes(KNOWN_NEW_TITLE)),
    'the known artist’s new track is listed',
  ).to.equal(true)
}

const walkThroughFilters = async (page, prefix) => {
  await assertDefaults(page, prefix)
  await setFilter(page, `${prefix}-unheard-only`, false, {
    title: HEARD_TITLE,
    shown: true,
    message: 'List the heard track after unticking Unheard only.',
  })
  await setFilter(page, `${prefix}-new-only`, true, {
    title: KNOWN_NEW_TITLE,
    shown: false,
    message: 'Hide the track by an artist the user has bought from after ticking New artists only.',
  })
}

module.exports.cartFilters = ({ page }) => walkThroughFilters(page, 'cart-search')

module.exports.trackFilters = async ({ page }) => {
  await walkThroughFilters(page, 'similar-search')
  const params = new URL(page.url()).searchParams
  expect(params.get('newArtistsOnly'), 'the address keeps New artists only').to.equal('true')
  expect(params.get('onlyNew') || '', 'the address keeps Unheard only unticked').to.equal('')
}
