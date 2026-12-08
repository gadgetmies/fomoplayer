import type { PageContext } from './setup'
import type { Page } from 'playwright'
import { expect } from 'chai'
import { dismissOnboarding, waitForWithTimeoutMessage } from './setup'

// Shared browser interactions/assertions for the "search term stays visible after a reload on a phone" demo. Both the
// local (demo-test) and preview (demo-preview) entry files import these verbatim; the tracks are seeded the same way in
// both (seedTracks branches on PREVIEW_URL).
//
// On a phone the search bar is narrow until it is focused. After a reload the bar shows the search of the address as
// a pill, and that pill must be inside the bar, not scrolled past its left edge to make room for the empty input.

const BAR = '.menu_search .search_bar_pills'
const SEARCH_INPUT = '.menu_search .search_input_pills'
const PILLS = '.menu_search .search_pill'
const ROWS = '.tracks-table .track'

const searchOnPhone = async ({ page }: PageContext) => {
  await page.goto('/tracks/recent')
  await waitForWithTimeoutMessage(
    () => page.waitForSelector(ROWS, { timeout: 20000 }),
    'Load the recently added tracks before searching.',
  )
  await dismissOnboarding(page)

  const input = page.locator(SEARCH_INPUT)
  await input.click()
  await input.pressSequentially('noisia', { delay: 40 })
  await input.press('Enter')
  await waitForWithTimeoutMessage(
    () =>
      page.waitForFunction(() => new URL(window.location.href).searchParams.get('q') === 'noisia', null, {
        timeout: 5000,
      }),
    'The address shows the search for "noisia".',
  )
}

const pillPlacement = (page: Page) =>
  page.$eval(BAR, (bar) => {
    const barBox = bar.getBoundingClientRect()
    const pill = bar.querySelector('.search_pill')
    const pillBox = pill!.getBoundingClientRect()
    return {
      barLeft: Math.round(barBox.left),
      barRight: Math.round(barBox.right),
      pillLeft: Math.round(pillBox.left),
      pillRight: Math.round(pillBox.right),
      scrollLeft: bar.scrollLeft,
      text: pill!.textContent.trim(),
    }
  })

const termIsVisibleAfterReload = async ({ page }: PageContext) => {
  await page.reload()
  await waitForWithTimeoutMessage(
    () => page.waitForSelector(PILLS, { timeout: 15000 }),
    'After the reload the search bar shows the search of the address as a pill.',
  )
  await waitForWithTimeoutMessage(
    () => page.waitForSelector(ROWS, { timeout: 15000 }),
    'After the reload the results of the search are listed.',
  )
  // Let the layout settle (fonts, the subscribe button that appears beside an active search)
  await page.waitForTimeout(1000)

  const placement = await pillPlacement(page)
  expect(placement.text, 'the pill shows the searched word').to.equal('noisia')
  expect(placement.pillLeft, `the pill starts inside the bar: ${JSON.stringify(placement)}`).to.be.at.least(
    placement.barLeft,
  )
  expect(placement.pillLeft, `the pill is not scrolled out of the bar: ${JSON.stringify(placement)}`).to.be.below(
    placement.barRight,
  )
}

// Tapping the bar to type more still scrolls the input into view
const inputIsVisibleWhenTapped = async ({ page }: PageContext) => {
  await page.locator(BAR).click({ position: { x: 4, y: 4 } })
  const placement = await page.$eval(BAR, (bar) => {
    const barBox = bar.getBoundingClientRect()
    const inputBox = bar.querySelector('input')!.getBoundingClientRect()
    return {
      focused: document.activeElement === bar.querySelector('input'),
      barLeft: Math.round(barBox.left),
      barRight: Math.round(barBox.right),
      inputLeft: Math.round(inputBox.left),
      inputRight: Math.round(inputBox.right),
    }
  })
  expect(placement.focused, 'tapping the bar focuses its input').to.equal(true)
  expect(placement.inputLeft, `the input starts inside the bar: ${JSON.stringify(placement)}`).to.be.at.least(
    placement.barLeft,
  )
  expect(placement.inputRight, `the input ends inside the bar: ${JSON.stringify(placement)}`).to.be.at.most(
    placement.barRight,
  )
}

export { searchOnPhone, termIsVisibleAfterReload, inputIsVisibleWhenTapped }
