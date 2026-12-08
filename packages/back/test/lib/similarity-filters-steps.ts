// Browser steps shared by the local and preview similarity filters demo tests. The cart's "Find similar" and a
// track's "Find similar" (the address the player's button opens) both show Unheard only (ticked) and New artists only
// (unticked): unticking Unheard only brings back a heard track, ticking New artists only hides a track by an artist
// the user has bought from. Only the seeding differs per environment; these steps do not.

import type { PageContext } from './setup'
import type { Page } from 'playwright'
import { expect } from 'chai'
import { waitForWithTimeoutMessage } from './setup'
import { SEARCH_TIMEOUT, openCartAndFindSimilar } from './cart-similarity-steps'
import { HEARD_TITLE, KNOWN_NEW_TITLE, SEED_TITLE } from './similarity-filters-seed'

const pause = (page: Page, ms = 800) => page.waitForTimeout(ms)

const rowTitles = (page: Page) =>
  page.$$eval('.tracks-table tbody tr.track .title-cell', (cells) => cells.map((c) => c.textContent!.trim()))

const waitForTitle = (page: Page, title: string, shown: boolean, message: string) =>
  waitForWithTimeoutMessage(
    () =>
      page.waitForFunction(
        ({ title, shown }) =>
          Array.from(document.querySelectorAll('.tracks-table tbody tr.track .title-cell')).some((c) =>
            c.textContent!.includes(title),
          ) === shown,
        { title, shown },
        { timeout: SEARCH_TIMEOUT },
      ),
    message,
  )

// Ticks or unticks a filter and waits for the list to change as expected.
const setFilter = async (
  page: Page,
  testId: string,
  checked: boolean,
  { title, shown, message }: { title: string; shown: boolean; message: string },
) => {
  const box = page.locator(`[data-testid="${testId}"]`)
  expect(await box.isChecked(), `${testId} starts ${checked ? 'unticked' : 'ticked'}`).to.equal(!checked)
  await box.setChecked(checked)
  await waitForTitle(page, title, shown, message)
  await pause(page, 1500)
}

export const openCartSearch = openCartAndFindSimilar

export const openTrackSearch = async (page: Page, seedTrack: { id: number | string }) => {
  await page.goto(`/search?q=${encodeURIComponent(`track:~${seedTrack.id}`)}&onlyNew=true`)
  await waitForWithTimeoutMessage(
    () => page.waitForSelector('[data-testid="similar-search-controls"]', { timeout: 20000 }),
    'Show the filters above the results of a track similarity search.',
  )
  await waitForTitle(page, 'fpcartsimdemo Near B2', true, `List tracks similar to ${SEED_TITLE}.`)
  await pause(page, 1500)
}

const assertDefaults = async (page: Page, prefix: string) => {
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

const walkThroughFilters = async (page: Page, prefix: string) => {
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

export const cartFilters = ({ page }: PageContext) => walkThroughFilters(page, 'cart-search')

export const trackFilters = async ({ page }: PageContext) => {
  await walkThroughFilters(page, 'similar-search')
  const params = new URL(page.url()).searchParams
  expect(params.get('newArtistsOnly'), 'the address keeps New artists only').to.equal('true')
  expect(params.get('onlyNew') || '', 'the address keeps Unheard only unticked').to.equal('')
}
