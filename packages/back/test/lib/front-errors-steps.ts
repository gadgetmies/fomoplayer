// Browser steps shared by the front-end error tests (the plain browser test and the local / preview demo pair): the
// cart popup search filters the carts, a failing part of the page is drawn again with a notice below the top bar while
// the playing track and the rest of the page stay, and a part that keeps failing offers Try again and Reload page.
// The failures are forced with the ?crashTest=<part> hook (see docs/front-end-errors.md).

import type { PageContext } from './setup'
import type { Locator, Page } from 'playwright'
import { expect } from 'chai'
import { dismissOnboarding, waitForWithTimeoutMessage } from './setup'
import { CART_NAMES } from './front-errors-seed'

const ROW = '.tracks-table tbody tr.track'
const CART_POPUP = '.cart-popup.popup_content'
const pause = (page: Page, ms = 800) => page.waitForTimeout(ms)

const waitFor = <A>(page: Page, fn: (arg: A) => unknown, arg: A, message: string, timeout = 10000) =>
  waitForWithTimeoutMessage(() => page.waitForFunction(fn as (arg: unknown) => unknown, arg, { timeout }), message)

// Set in the page by the steps to tell a reload from a re-render.
interface FrontErrorsWindow extends Window {
  __frontErrorsPageLoad?: boolean
}

const visibleCartNames = (popup: Locator) =>
  popup.locator('.carts-list .cart-button').evaluateAll((buttons) => buttons.map((b) => b.textContent!.trim()))

const noticeText = (page: Page) =>
  page.$eval('[data-testid="error-notice-message"]', (el) => el.textContent!.trim()).catch(() => null)

// Adds or removes the crash test hook in the address without loading the page again; the app re-renders on the
// history change, which is when the named part fails.
const setCrashTest = (page: Page, value: string | null) =>
  page.evaluate((crashTest) => {
    const url = new URL(window.location.href)
    if (crashTest) url.searchParams.set('crashTest', crashTest)
    else url.searchParams.delete('crashTest')
    window.history.pushState(window.history.state, '', url)
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }))
  }, value)

export const openTracks = async (page: Page) => {
  await page.goto('/tracks/recent')
  try {
    await page.waitForSelector(ROW, { timeout: 20000 })
  } catch {
    await page.goto('/tracks/recent')
    await waitForWithTimeoutMessage(
      () => page.waitForSelector(ROW, { timeout: 20000 }),
      'Load the tracks table with the seeded tracks.',
    )
  }
  await dismissOnboarding(page)
  // Set on this page load only: still there later means the page was never reloaded.
  await page.evaluate(() => {
    ;(window as FrontErrorsWindow).__frontErrorsPageLoad = true
  })
}

const searchInCartPopup = async (page: Page, popupHost: Locator) => {
  const caret = popupHost.locator('.button-drop_down-right').first()
  await waitForWithTimeoutMessage(
    () => caret.waitFor({ state: 'visible', timeout: 10000 }),
    'Show the cart popup caret.',
  )
  await caret.hover()
  const popup = popupHost.locator(CART_POPUP).first()
  await waitForWithTimeoutMessage(
    () => popup.locator('.cart-button').first().waitFor({ state: 'visible', timeout: 10000 }),
    'Pointing at the cart caret should open the cart popup with the carts listed.',
  )
  await pause(page)
  const search = popup.locator('input').first()
  await search.click()
  await search.pressSequentially('acid', { delay: 80 })
  await pause(page)
  expect(await page.$('.error-fallback'), 'typing in the cart search does not crash the page').to.equal(null)
  const names = await visibleCartNames(popup)
  expect(names, 'the matching cart is listed').to.include(CART_NAMES[0])
  expect(
    names.every((name: string) => name.toLowerCase().includes('acid')),
    `only matching carts: ${names.join(', ')}`,
  ).to.equal(true)
  await search.fill('')
  await pause(page, 300)
  expect(await visibleCartNames(popup), 'clearing the search lists every cart again').to.include.members(CART_NAMES)
  await page.mouse.move(0, 0)
  await pause(page)
}

export const cartPopupSearchFiltersOnATrackRow = async ({ page }: PageContext) => {
  await searchInCartPopup(page, page.locator(ROW).first())
}

export const playFirstTrack = async ({ page }: PageContext) => {
  await page.locator(`${ROW} .title-cell`).first().click()
  await waitFor(page, (row) => Boolean(document.querySelector(`${row}.playing`)), ROW, 'Play the first track.')
  await pause(page)
}

export const cartPopupSearchFiltersInThePlayer = async ({ page }: PageContext) => {
  await searchInCartPopup(page, page.locator('.preview').first())
}

const playingTitle = (page: Page) =>
  page.$eval(`${ROW}.playing .title-cell`, (cell) => cell.textContent.trim()).catch(() => null)

export const trackListFailureKeepsThePlayingTrack = async ({ page }: PageContext) => {
  const playing = await playingTitle(page)
  expect(playing, 'a track is playing before the failure').to.be.a('string')
  await setCrashTest(page, 'tracks')
  await waitFor(
    page,
    () => document.querySelector('[data-testid="error-notice"]'),
    undefined,
    'Show the error notice below the top bar when the track list fails.',
  )
  expect(await noticeText(page)).to.equal('The track list hit an error and was restored.')
  await waitForWithTimeoutMessage(
    () => page.waitForSelector(`${ROW}.playing`, { timeout: 10000 }),
    'Draw the track list again, with the playing track marked.',
  )
  expect(await playingTitle(page), 'the same track is still playing').to.equal(playing)
  expect(
    await page.evaluate(() => (window as FrontErrorsWindow).__frontErrorsPageLoad),
    'the page was not reloaded',
  ).to.equal(true)
  expect(await page.$('[data-testid="error-notice-reload"]'), 'a one-off failure offers no reload').to.equal(null)
  const noticeBelowTopBar = await page.evaluate(() => {
    const notice = document.querySelector('[data-testid="error-notice"]')!.getBoundingClientRect()
    const topBar = document.querySelector('.top_bar')!.getBoundingClientRect()
    return notice.top >= topBar.bottom - 1
  })
  expect(noticeBelowTopBar, 'the notice sits below the top bar').to.equal(true)
  await pause(page, 1500)
  await setCrashTest(page, null)
  await page.click('[data-testid="error-notice"] .undo-notice-close')
  expect(await page.$('[data-testid="error-notice"]'), 'the notice closes').to.equal(null)
}

export const repeatedFailureOffersTryAgainAndReload = async ({ page }: PageContext) => {
  await setCrashTest(page, 'player:2')
  await waitForWithTimeoutMessage(
    () => page.waitForSelector('[data-testid="recoverable-placeholder-player"]', { timeout: 10000 }),
    'Show "could not be shown" in place of a player that failed again right after it was restored.',
  )
  expect(await noticeText(page)).to.equal('The player could not be shown.')
  expect(await page.$('[data-testid="error-notice-reload"]'), 'the notice offers Reload page').to.not.equal(null)
  expect(await page.locator(ROW).count(), 'the track list is still there').to.be.greaterThan(0)
  expect(
    await page.evaluate(() => (window as FrontErrorsWindow).__frontErrorsPageLoad),
    'the page was not reloaded',
  ).to.equal(true)
  await pause(page, 1500)
  await page.click('[data-testid="recoverable-try-again-player"]')
  await waitForWithTimeoutMessage(
    () => page.waitForSelector('.preview', { timeout: 10000 }),
    'Try again draws the player again.',
  )
  expect(await page.$('[data-testid="recoverable-placeholder-player"]')).to.equal(null)
  await setCrashTest(page, null)
  await pause(page)
}

export const errorOutsideRenderingOnlyShowsTheNotice = async ({ page }: PageContext) => {
  const rows = await page.locator(ROW).count()
  await page.evaluate(() => {
    setTimeout(() => {
      throw new Error('Saving the demo setting failed')
    })
  })
  await waitFor(
    page,
    () => document.querySelector('[data-testid="error-notice-message"]')?.textContent.includes('Saving the demo'),
    undefined,
    'Show an error thrown in a timer in the notice.',
  )
  expect(await noticeText(page)).to.equal('Something went wrong: Saving the demo setting failed')
  await page.evaluate(() => {
    Promise.reject(new Error('Loading the demo list failed'))
  })
  await waitFor(
    page,
    () => document.querySelector('[data-testid="error-notice-message"]')?.textContent.includes('Loading the demo'),
    undefined,
    'Show a promise rejection nobody handled in the notice.',
  )
  await page.evaluate(() => {
    Promise.reject(Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' }))
  })
  await pause(page, 500)
  expect(await noticeText(page), 'an aborted request shows no notice').to.equal(
    'Something went wrong: Loading the demo list failed',
  )
  expect(await page.locator(ROW).count(), 'the list is unchanged').to.equal(rows)
  expect(
    await page.evaluate(() => (window as FrontErrorsWindow).__frontErrorsPageLoad),
    'the page was not reloaded',
  ).to.equal(true)
  expect(await page.$('[data-testid="error-notice-reload"]'), 'no reload is offered').to.equal(null)
  await page.click('[data-testid="error-notice"] .undo-notice-close')
}
