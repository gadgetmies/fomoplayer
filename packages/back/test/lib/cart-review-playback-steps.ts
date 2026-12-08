// Browser steps shared by the local and preview cart review playback demo tests. Only the seeding could differ per
// environment (see cart-review-playback-seed.js); these steps do not.

import type { Cart } from 'fomoplayer_shared/types'
import type { PageContext } from './setup'
import type { Page, Request } from 'playwright'
import { expect } from 'chai'
import { waitForWithTimeoutMessage } from './setup'
import { OTHER_CART_NAME, PAGING_TRACKS, titleOf } from './cart-review-playback-seed'

const ROW = '.tracks-table tbody tr.track'
const NEXT_BUTTON = 'button[aria-label^="Next"]:visible >> nth=0'
const pause = (page: Page, ms = 800) => page.waitForTimeout(ms)

const rowTitles = (page: Page) =>
  page.$$eval(`${ROW} .title-cell`, (cells) => cells.map((cell) => cell.textContent.trim()))

const rowFor = (page: Page, key: string) =>
  page.locator(ROW, { has: page.locator('.title-cell', { hasText: titleOf(key) }) })

const waitFor = <A>(page: Page, fn: (arg: A) => unknown, arg: A, message: string, timeout = 10000) =>
  waitForWithTimeoutMessage(() => page.waitForFunction(fn as (arg: unknown) => unknown, arg, { timeout }), message)

const waitForRows = async (page: Page, keys: string[], message: string) => {
  try {
    await page.waitForFunction(
      ({ selector, titles }) =>
        JSON.stringify(
          Array.from(document.querySelectorAll(`${selector} .title-cell`)).map((c) => c.textContent.trim()),
        ) === JSON.stringify(titles),
      { selector: ROW, titles: keys.map(titleOf) },
      { timeout: 10000 },
    )
  } catch (e) {
    throw new Error(`${message} Expected ${keys.join(', ')}, listed: ${(await rowTitles(page)).join(', ')}`)
  }
}

const waitForPlaying = (page: Page, key: string, message: string) =>
  waitFor(
    page,
    ({ selector, title }) => document.querySelector(`${selector}.playing .title-cell`)?.textContent!.trim() === title,
    { selector: ROW, title: titleOf(key) },
    message,
  )

const showTab = async (page: Page, tab: string, keys: string[]) => {
  await page.click(`[data-testid="cart-review-tab-${tab}"]`)
  await waitForRows(page, keys, `The ${tab} tab should list ${keys.join(', ')}.`)
  await pause(page)
}

const play = async (page: Page, key: string) => {
  await rowFor(page, key).locator('.title-cell').click()
  await waitForPlaying(page, key, `Clicking the row of ${key} should play it.`)
  await pause(page, 1500)
}

export const openCartAndTurnOnReview = async (page: Page, cart: Cart) => {
  await page.goto(`/carts/${cart.uuid}`)
  await waitForWithTimeoutMessage(
    () => page.waitForSelector('[data-testid="cart-review-switch"]', { state: 'attached', timeout: 20000 }),
    'Show the Review switch in the bar of the seeded demo cart.',
  )
  await waitForRows(page, ['PB1', 'PB2', 'PB3', 'PB4', 'PB5', 'PB6'], 'List the six demo tracks.')
  await pause(page)
  await page.click('label.toggle-button:has([data-testid="cart-review-switch"])')
  await waitFor(
    page,
    () => document.querySelector<HTMLInputElement>('#cart-review-tab-all')?.checked,
    undefined,
    'Turning review on should open the All tab.',
  )
  await pause(page)
}

// The other cart's entry in the cart menu of a row. On desktop the menu is open while the pointer is over its caret.
const otherCartEntry = async (page: Page, key: string) => {
  const entry = rowFor(page, key).locator('.cart-popup .cart-button', { hasText: OTHER_CART_NAME }).first()
  if (!(await entry.isVisible())) await rowFor(page, key).locator('.cart-cell .button-drop_down-right').first().hover()
  await waitForWithTimeoutMessage(
    () => entry.waitFor({ state: 'visible', timeout: 10000 }),
    `The cart menu of ${key} should list ${OTHER_CART_NAME}.`,
  )
  return entry
}

// Waits until the other cart's entry in the row's cart menu shows the icon: minus while the track is in that cart.
const waitForEntryIcon = (page: Page, key: string, icon: string, message: string) =>
  waitFor(
    page,
    ({ selector, title, name, icon }) => {
      const row = Array.from(document.querySelectorAll(selector)).find(
        (r) => r.querySelector('.title-cell')?.textContent!.trim() === title,
      )
      const entry = Array.from(row?.querySelectorAll('.cart-popup .cart-button') || []).find((button) =>
        button.textContent!.includes(name),
      )
      return Boolean(entry?.querySelector(`svg[data-icon="${icon}"]`))
    },
    { selector: ROW, title: titleOf(key), name: OTHER_CART_NAME, icon },
    message,
  )

export const otherCartInRowMenu = async ({ page }: PageContext) => {
  const entry = await otherCartEntry(page, 'PB2')
  await waitForEntryIcon(page, 'PB2', 'minus', `The cart menu shows PB2 in ${OTHER_CART_NAME}.`)
  await pause(page)
  await entry.click()
  await waitForEntryIcon(page, 'PB2', 'plus', `Removing PB2 from ${OTHER_CART_NAME} should switch its entry to add.`)
  await pause(page, 1500)
  await (await otherCartEntry(page, 'PB2')).click()
  await waitForEntryIcon(
    page,
    'PB2',
    'minus',
    `Adding PB2 back to ${OTHER_CART_NAME} should switch its entry to remove.`,
  )
  await pause(page)
  await page.mouse.move(5, 5)
}

export const nextPlaysTheAcceptedTab = async ({ page }: PageContext) => {
  await showTab(page, 'accepted', ['PB1', 'PB3'])
  await play(page, 'PB1')
  await page.click(NEXT_BUTTON)
  await waitForPlaying(page, 'PB3', 'Next on the Accepted tab should play the next accepted track.')
  await pause(page, 1500)
}

export const nextSkipsATrackRemovedFromTheCart = async ({ page }: PageContext) => {
  await showTab(page, 'to-review', ['PB2', 'PB5', 'PB6'])
  await play(page, 'PB2')
  const cartButton = rowFor(page, 'PB5').locator('.cart-cell .button-drop_down-left').first()
  await cartButton.click()
  await waitFor(
    page,
    ({ selector, title }) => {
      const row = Array.from(document.querySelectorAll(selector)).find(
        (r) => r.querySelector('.title-cell')?.textContent!.trim() === title,
      )
      return row
        ?.querySelector<HTMLElement>('.cart-cell .button-drop_down-left')
        ?.title.toLowerCase()
        .includes('add to cart')
    },
    { selector: ROW, title: titleOf('PB5') },
    'Removing PB5 from the cart keeps its row with an add button.',
  )
  await waitForPlaying(page, 'PB2', 'Removing another track from the cart keeps PB2 playing.')
  await pause(page, 1500)
  await page.click(NEXT_BUTTON)
  await waitForPlaying(page, 'PB6', 'Next should step over PB5, which is no longer in the cart.')
  expect(await rowTitles(page)).to.include(titleOf('PB5'))
  await pause(page, 1500)
}

// The track the player plays and whether it is playing, read from the app's audio element: its preview's file name.
const playerState = (page: Page) =>
  page.evaluate(() => {
    const audio = document.querySelector('audio')
    return { file: audio?.src.split('/').pop() || null, paused: audio ? audio.paused : null }
  })

const waitForPlayerOn = async (page: Page, key: string, message: string) => {
  try {
    await page.waitForFunction(
      (file) => {
        const audio = document.querySelector('audio')
        return Boolean(audio && audio.src.endsWith(`/${file}`) && !audio.paused)
      },
      `${key.toLowerCase()}.mp3`,
      { timeout: 15000 },
    )
  } catch (e) {
    const { file, paused } = await playerState(page)
    throw new Error(`${message} The player has ${file} ${paused ? 'paused' : 'playing'}.`)
  }
}

const openPagingCartAndTurnOnReview = async (page: Page, cart: Cart) => {
  await page.goto(`/carts/${cart.uuid}`)
  await waitForWithTimeoutMessage(
    () => page.waitForSelector('[data-testid="cart-review-switch"]', { state: 'attached', timeout: 20000 }),
    'Show the Review switch in the bar of the seeded paging cart.',
  )
  await waitForWithTimeoutMessage(
    () => rowFor(page, 'PG01').waitFor({ state: 'visible', timeout: 10000 }),
    'List the first track of the paging cart.',
  )
  await pause(page)
  await page.click('label.toggle-button:has([data-testid="cart-review-switch"])')
  await waitFor(
    page,
    () => document.querySelector<HTMLInputElement>('#cart-review-tab-all')?.checked,
    undefined,
    'Turning review on should open the All tab.',
  )
  await pause(page)
}

const showPagingTab = async (page: Page, tab: string, firstKey: string) => {
  await page.click(`[data-testid="cart-review-tab-${tab}"]`)
  await waitFor(
    page,
    ({ selector, title }) => document.querySelector(`${selector} .title-cell`)?.textContent!.trim() === title,
    { selector: ROW, title: titleOf(firstKey) },
    `The ${tab} tab should start with ${firstKey}.`,
  )
  await pause(page)
}

// Records the offsets of the cart pages the app requests after the first, until `stop` is called: Next must find the
// later pages unloaded for the steps to show that Next loads them.
const recordLaterPageRequests = (page: Page) => {
  const offsets: number[] = []
  const listener = (request: Request) => {
    const match = request.url().match(/\/api\/carts\/[^?]+\?offset=(\d+)/)
    if (match && Number(match[1]) > 0) offsets.push(Number(match[1]))
  }
  page.on('request', listener)
  return { offsets, stop: () => page.off('request', listener) }
}

const toReviewKeys = PAGING_TRACKS.filter(({ state }) => !state).map(({ key }) => key)

// Opens the paging cart. On its All tab the loaded page (PG01-PG20) and the next one (PG21-PG40) are all decided: Next
// loads pages until one has a track to review and plays it.
export const nextOnAllLoadsPagesUntilATrackToReview = async ({
  page,
  pagingCart,
}: PageContext & { pagingCart: Cart }) => {
  await openPagingCartAndTurnOnReview(page, pagingCart)
  await showPagingTab(page, 'all', 'PG01')
  const laterPages = recordLaterPageRequests(page)
  try {
    await play(page, 'PG01')
    expect(laterPages.offsets, 'No later page is loaded before Next').to.deep.equal([])
    await page.click(NEXT_BUTTON)
    await waitForPlayerOn(page, toReviewKeys[0], `Next on All should load pages until ${toReviewKeys[0]} and play it.`)
  } finally {
    laterPages.stop()
  }
  await pause(page, 1500)
}

// To review tab: a page of tracks to review is listed. Next steps to its last row without scrolling the list (scrolling
// near its end loads the next page), and Next on the last row loads the next page and plays its first track.
export const nextOnToReviewLoadsTheNextPage = async ({ page }: PageContext) => {
  const firstUnloaded = toReviewKeys[20]
  await showPagingTab(page, 'to-review', toReviewKeys[0])
  const laterPages = recordLaterPageRequests(page)
  try {
    await play(page, toReviewKeys[0])
    for (const key of toReviewKeys.slice(1, 20)) {
      await page.click(NEXT_BUTTON)
      await waitForPlayerOn(page, key, `Next on To review should play ${key}.`)
    }
    expect(laterPages.offsets, 'No later page is loaded before Next on the last row').to.deep.equal([])
    await pause(page, 1500)
    await page.click(NEXT_BUTTON)
    await waitForPlayerOn(page, firstUnloaded, `Next on To review should load the next page and play ${firstUnloaded}.`)
  } finally {
    laterPages.stop()
  }
  await pause(page, 1500)
}
