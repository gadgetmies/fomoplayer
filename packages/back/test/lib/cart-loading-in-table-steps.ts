import type { Cart } from 'fomoplayer_shared/types'
import type { Page, Request, Route } from 'playwright'
import type { PageContext } from './setup'
import { expect } from 'chai'
import { dismissOnboarding, waitForWithTimeoutMessage } from './setup'
import { fetchViaBrowser, ensureOk } from './cart-similarity-seed'

// Shared browser interactions/assertions for the "Fetching cart details shows in the track list" demo. Both the local
// (demo-test) and preview (demo-preview) entry files import these verbatim; the tracks and the cart are seeded the
// same way in both (seedTracks branches on PREVIEW_URL, the cart is filled through the UI).

const TRACK_SELECTOR = '.tracks-table .track'
const TOP_BAR = '.tracks-table-header .cart-bar-group'
const FILTER_INPUT = `${TOP_BAR} .cart-filter input`
const LOADING_ROW = '.tracks-table tbody .cart-fetching-details'
const HEADER_INFO_ROW = '.tracks-table-header th'

const topBarHeight = (page: Page) =>
  page.locator(TOP_BAR).evaluate((bar) => Math.round(bar.getBoundingClientRect().height))

// The request that loads a page of a cart's tracks: GET <api>/carts/<uuid>?offset=…
const isCartPageRequest = (url: URL) => /\/carts\/[^/]+$/.test(url.pathname) && url.searchParams.has('offset')

// Holds the cart page requests in the browser until `release` is called, so the loading state can be seen and checked
// instead of flashing by. `stop` releases them and waits for their responses before removing the route (removing it
// while a handler is still waiting makes route.fallback() fail with "Route is already handled").
const holdCartPageRequests = async (page: Page) => {
  let release: () => void
  const released = new Promise<void>((resolve) => (release = resolve))
  const heldRequests: Request[] = []
  const handler = async (route: Route) => {
    if (route.request().method() === 'GET') {
      heldRequests.push(route.request())
      await released
    }
    await route.fallback()
  }
  await page.route(isCartPageRequest, handler)
  return {
    release: () => release(),
    stop: async () => {
      release()
      await Promise.all(heldRequests.map((request) => request.response().catch(() => null)))
      await page.unroute(isCartPageRequest, handler)
    },
  }
}

const OTHER_CART_NAME = 'Cart loading demo other'
const CARTS_MENU_BUTTON = '.menu_left a, .menu_left button'

// A second cart to switch away from, so switching back to the default cart shows its loading state (a fresh page load
// shows the app's start-up overlay instead). Idempotent: the cart is reused when an earlier run left it.
const ensureOtherCart = async (page: Page) => {
  const carts = ensureOk('Listing carts', await fetchViaBrowser(page, '/api/me/carts')).json || []
  const defaultCart = carts.find(
    ({ is_default, isDefault }: { is_default?: boolean; isDefault?: boolean }) => is_default || isDefault,
  )
  if (!defaultCart) throw new Error(`No default cart among ${JSON.stringify(carts.map(({ name }: Cart) => name))}`)
  const otherCart =
    carts.find(({ name }: Cart) => name === OTHER_CART_NAME) ||
    ensureOk(
      `Creating the cart ${OTHER_CART_NAME}`,
      await fetchViaBrowser(page, '/api/me/carts', { method: 'POST', body: { name: OTHER_CART_NAME } }),
    ).json
  return { defaultCart, otherCart }
}

// Opens the other cart, then picks the default cart from the Carts menu with its tracks request held, so the loading
// state stays on screen while it is checked.
const switchCartWhileItsTracksAreHeld = async ({
  page,
  defaultCart,
  otherCart,
}: PageContext & { defaultCart: Cart; otherCart: Cart }) => {
  await page.goto(`/carts/${otherCart.uuid}`)
  await waitForWithTimeoutMessage(
    () => page.waitForSelector(TOP_BAR, { state: 'visible', timeout: 20000 }),
    'Open the other demo cart.',
  )
  await dismissOnboarding(page)

  const loadedBarHeight = await topBarHeight(page)
  const hold = await holdCartPageRequests(page)
  try {
    const cartsButton = page.locator(CARTS_MENU_BUTTON).filter({ hasText: 'Carts' }).first()
    await cartsButton.hover()
    const defaultCartEntry = page.locator(`.popup_content a[href="/carts/${defaultCart.uuid}"]`).first()
    await waitForWithTimeoutMessage(
      () => defaultCartEntry.waitFor({ state: 'visible', timeout: 10000 }),
      'Open the Carts menu in the top navigation.',
    )
    const cartRequested = page.waitForRequest((request) => isCartPageRequest(new URL(request.url())), {
      timeout: 15000,
    })
    await defaultCartEntry.click({ timeout: 10000 })
    await waitForWithTimeoutMessage(() => cartRequested, 'Picking the default cart requests its tracks.')

    await waitForWithTimeoutMessage(
      () => page.waitForSelector(LOADING_ROW, { state: 'visible', timeout: 15000 }),
      'Show "Fetching cart details" in the track list while the cart loads.',
    )
    expect(await page.locator(LOADING_ROW).innerText()).to.include('Fetching cart details')
    expect(await page.locator(TOP_BAR).isVisible(), 'the cart top bar stays on screen while loading').to.equal(true)
    expect(await page.isDisabled(FILTER_INPUT), 'the filter is disabled while loading').to.equal(true)
    expect(await topBarHeight(page), 'the top bar keeps its height while loading').to.equal(loadedBarHeight)
    const headerInfo = await page.locator(HEADER_INFO_ROW).allInnerTexts()
    expect(headerInfo.join(' '), 'the loading message is not in the table header').not.to.include(
      'Fetching cart details',
    )
    await page.waitForTimeout(1500) // let the recording show the loading state
  } finally {
    await hold.stop()
  }
}

const assertFilterUsableOnceLoaded = async ({ page, trackTitle }: PageContext & { trackTitle: string }) => {
  await waitForWithTimeoutMessage(
    () => page.waitForSelector(LOADING_ROW, { state: 'detached', timeout: 15000 }),
    'Remove the loading row once the cart has loaded.',
  )
  await waitForWithTimeoutMessage(
    () => page.waitForSelector(TRACK_SELECTOR, { timeout: 15000 }),
    'List the cart tracks once loaded.',
  )
  expect(await page.isEnabled(FILTER_INPUT), 'the filter is usable once loaded').to.equal(true)

  await page.fill(FILTER_INPUT, trackTitle)
  await waitForWithTimeoutMessage(
    () =>
      page.waitForFunction(
        (title) =>
          Array.from(document.querySelectorAll('.tracks-table .track .title-cell')).some((cell) =>
            cell.textContent.includes(title),
          ),
        trackTitle,
        { timeout: 10000 },
      ),
    'Filtering by the cart track title keeps that track listed.',
  )
  await page.waitForTimeout(800)
  await page.fill(FILTER_INPUT, '')
}

export { ensureOtherCart, switchCartWhileItsTracksAreHeld, assertFilterUsableOnceLoaded }
