// Browser steps shared by the local and preview cart similarity demo tests. Both open the seeded demo cart, start
// "Find similar", and walk through the feature: groups, the map toggle, a group chip, "Not this" and
// "Save group as cart". Only the seeding differs per environment (see cart-similarity-seed.js); these steps do not.

import type { Cart } from 'fomoplayer_shared/types'
import type { PageContext } from './setup'
import type { Page } from 'playwright'
import { expect } from 'chai'
import { waitForWithTimeoutMessage } from './setup'
import { titleOf, DEMO_TRACKS } from './cart-similarity-seed'

const rowTitles = (page: Page) =>
  page.$$eval('.tracks-table tbody tr.track .title-cell', (cells) => cells.map((c) => c.textContent.trim()))

const nearTitles = DEMO_TRACKS.filter(({ inCart, key }) => !inCart && key.startsWith('Near')).map(({ key }) =>
  titleOf(key),
)
const cartTitles = DEMO_TRACKS.filter(({ inCart }) => inCart).map(({ key }) => titleOf(key))

const pause = (page: Page, ms = 800) => page.waitForTimeout(ms)

// A cart search on the Railway preview can take well over a minute: the service may have just woken from sleep and
// the search runs on the preview's small database instance.
const SEARCH_TIMEOUT = process.env.PREVIEW_URL ? 180000 : 60000

export const openCartAndFindSimilar = async (page: Page, cart: Cart) => {
  await page.goto(`/carts/${cart.uuid}`)
  await waitForWithTimeoutMessage(
    () => page.waitForSelector('[data-testid="cart-find-similar"]', { timeout: 20000 }),
    'Show the "Find similar" button in the header of the seeded demo cart.',
  )
  const icon = await page.$eval('[data-testid="cart-find-similar"] svg', (svg) => svg.dataset.icon)
  expect(icon, 'the cart’s Find similar has the same icon as the player’s').to.equal('circle-nodes')
  await pause(page)
  await page.click('[data-testid="cart-find-similar"]')
  await waitForWithTimeoutMessage(
    () => page.waitForSelector('[data-testid="cart-search-chip"]', { timeout: SEARCH_TIMEOUT }),
    'Show the group chips once the cart similarity search has returned.',
  )
  await waitForWithTimeoutMessage(
    () =>
      page.waitForFunction(
        (token) =>
          Array.from(document.querySelectorAll('.tracks-table tbody tr.track .title-cell')).some((c) =>
            c.textContent.includes(token),
          ),
        'fpcartsimdemo Near',
        { timeout: 30000 },
      ),
    'List tracks similar to the cart.',
  )
  await pause(page, 1500)
}

export const assertGroupedResults = async ({ page }: PageContext) => {
  const chips = await page.$$('[data-testid="cart-search-chip"]')
  expect(chips.length, 'the demo cart has two styles, so at least two groups').to.be.at.least(2)
  expect(page.url()).to.include('/search?q=cart')

  const titles = await rowTitles(page)
  expect(titles).to.include.members(nearTitles)
  for (const title of cartTitles) expect(titles, 'the cart’s own tracks are never results').to.not.include(title)

  const fits = await page.$$eval('.cart-search-fit .pill-button-contents', (pills) =>
    pills.map((p) => Number(p.textContent.trim())),
  )
  expect(fits.length).to.be.greaterThan(0)
  for (const fit of fits) expect(fit).to.be.within(0, 100)
}

export const toggleMap = async ({ page }: PageContext) => {
  await page.click('[data-testid="cart-search-map-toggle"]')
  await waitForWithTimeoutMessage(
    () => page.waitForSelector('[data-testid="cart-search-map-result"]', { timeout: 10000 }),
    'Draw the results on the map after turning the Map toggle on.',
  )
  await pause(page, 1500)
  await page.click('[data-testid="cart-search-map-toggle"]')
  await page.waitForSelector('[data-testid="cart-search-map-result"]', { state: 'detached', timeout: 10000 })
}

export const selectGroupAndMarkNotThis = async ({ page }: PageContext) => {
  await page.click('[data-testid="cart-search-chip"] >> nth=0')
  await waitForWithTimeoutMessage(
    () => page.waitForSelector('#cart-search-chip-0:checked', { state: 'attached', timeout: 10000 }),
    'Select the first group chip.',
  )
  await pause(page)
  const before = await rowTitles(page)
  expect(before.length).to.be.greaterThan(0)
  const missed = before[0]
  await page.click('tr.track [data-testid="cart-search-not-this"] >> nth=0')
  await waitForWithTimeoutMessage(
    () =>
      page.waitForFunction(
        (title) =>
          Array.from(document.querySelectorAll('.cart-search-misses .search_pill_name')).length > 0 &&
          !Array.from(document.querySelectorAll('.tracks-table tbody tr.track .title-cell')).some(
            (c) => c.textContent.trim() === title,
          ),
        missed,
        { timeout: SEARCH_TIMEOUT },
      ),
    'Hide the track marked "Not this" and list it in the Not this pills.',
  )
  await pause(page, 1500)
}

export const saveGroupAsCart = async ({ page }: PageContext) => {
  await page.click('[data-testid="cart-search-save"]')
  const name = `Cart similarity demo group ${Date.now()}`
  await page.fill('[data-testid="cart-search-save-name"]', name)
  await pause(page)
  await page.click('[data-testid="cart-search-save-submit"]')
  await waitForWithTimeoutMessage(
    () => page.waitForSelector('.cart-search-saved', { timeout: 20000 }),
    'Confirm that the group was saved as a new cart.',
  )
  const carts = await page.evaluate(async () => (await fetch('/api/me/carts', { credentials: 'same-origin' })).json())
  const created = carts.find((c: Cart) => c.name === name)
  expect(created, 'the saved group exists as a cart').to.exist
  await pause(page, 1500)
}

export { SEARCH_TIMEOUT }
