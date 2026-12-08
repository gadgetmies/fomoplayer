// Browser steps shared by the local and preview "cart review looks" demo tests (desktop and phone): the Review switch
// is a recessed track visible on the cart bar while off, the cart bar's controls (Filter box, buttons, review tabs)
// stand equally tall with the tabs on the Filter box's background while the Settings tabs keep their own height,
// decided tracks are dimmed in the All tab (rejected ones also struck through), and the cart popup of a dimmed row
// covers the whole screen on a phone. Only the seeding differs per environment (see cart-review-seed.js); these steps
// do not.

import type { Cart } from 'fomoplayer_shared/types'
import type { PageContext } from './setup'
import type { Page } from 'playwright'
import { expect } from 'chai'
import { waitForWithTimeoutMessage } from './setup'
import { titleOf } from './cart-review-seed'
import { assertCartPopupAnchoredBottomAndOnTop } from './cart-popup-mobile-steps'

const ROW = '.tracks-table tbody tr.track'
const SWITCH = '[data-testid="cart-review-switch"]'
const DIMMED_OPACITY = 0.45
const pause = (page: Page, ms = 800) => page.waitForTimeout(ms)

const rowFor = (page: Page, key: string) =>
  page.locator(ROW, { has: page.locator('.title-cell', { hasText: titleOf(key) }) })

const waitFor = <A>(page: Page, fn: (arg: A) => unknown, arg: A, message: string, timeout = 10000) =>
  waitForWithTimeoutMessage(() => page.waitForFunction(fn as (arg: unknown) => unknown, arg, { timeout }), message)

const waitForCounts = (page: Page, counts: Record<string, number>) =>
  waitFor(
    page,
    (expected) =>
      Object.entries(expected).every(([id, count]) => {
        const small = document.querySelector(`[data-testid="cart-review-tab-${id}"] small`)
        return small && Number(small.textContent.trim()) === count
      }),
    counts,
    `The review tabs should show the counts ${JSON.stringify(counts)}.`,
  )

// WCAG relative luminance of a computed `rgb(...)` colour.
const luminanceOf = (rgb: string) => {
  const [r, g, b] = rgb
    .match(/\d+(\.\d+)?/g)!
    .slice(0, 3)
    .map((v) => Number(v) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

// The switch's track fill, the colour of its inset rim (`box-shadow: inset 0 0 0 1px <colour>`) and the colour of the
// surface it sits on (the nearest ancestor with a background).
const switchColours = (page: Page) =>
  page.$eval(SWITCH, (input) => {
    const slider = input.parentElement!.querySelector('.toggle-button_slider')
    let surface = slider!.parentElement
    let surfaceColour
    while (surface) {
      const colour = getComputedStyle(surface).backgroundColor
      if (colour && colour !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(colour)) {
        surfaceColour = colour
        break
      }
      surface = surface.parentElement
    }
    const style = getComputedStyle(slider!)
    const rim = style.boxShadow.match(/rgba?\([^)]*\)/)
    return { track: style.backgroundColor, rim: rim && rim[0], surface: surfaceColour || 'rgb(0, 0, 0)' }
  })

// The rendered height and background of the cart bar's controls: the Filter box, the bar buttons (Find similar while
// not reviewing, Modify accepted and Modify rejected while reviewing) and the review-state and store tabs.
const cartBarControls = (page: Page) =>
  page.evaluate(() => {
    const look = (selector: string) => {
      const el = document.querySelector(selector)
      return el && { height: el.getBoundingClientRect().height, background: getComputedStyle(el).backgroundColor }
    }
    return {
      filter: look('.cart-bar-group .cart-filter .search_bar_pills'),
      findSimilar: look('[data-testid="cart-find-similar"]'),
      modifyAccepted: look('[data-testid="cart-review-modify-accepted"]'),
      modifyRejected: look('[data-testid="cart-review-modify-rejected"]'),
      reviewTabs: look('[role="radiogroup"][aria-label="Review state"]'),
      storeTabs: look('[role="radiogroup"][aria-label="Store"]'),
    }
  })

const expectSameHeights = (controls: Record<string, { height: number } | null>, names: string[]) => {
  const heights = Object.fromEntries(names.map((name: string) => [name, Math.round(controls[name]!.height)]))
  names.forEach((name: string) =>
    expect(heights[name], `${name} as tall as the Filter box: ${JSON.stringify(heights)}`).to.equal(heights.filter),
  )
}

// The opacity of each cell of a row (the Review column apart) and whether its title is struck through.
const rowLook = (page: Page, key: string) =>
  rowFor(page, key).evaluate((row) => ({
    cellOpacities: Array.from(row.children)
      .filter(
        (cell) =>
          cell.tagName === 'TD' && !cell.classList.contains('review-cell') && (cell as HTMLElement).offsetParent,
      )
      .map((cell) => Number(getComputedStyle(cell).opacity)),
    reviewCellOpacities: Array.from(row.querySelectorAll(':scope > td.review-cell'))
      .filter((cell) => (cell as HTMLElement).offsetParent)
      .map((cell) => Number(getComputedStyle(cell).opacity)),
    titleDecoration: getComputedStyle(row.querySelector('.title-cell')!).textDecorationLine,
  }))

interface RowLook {
  cellOpacities: number[]
  reviewCellOpacities: number[]
  titleDecoration: string
}

const expectDimmed = (look: RowLook, label: string) => {
  expect(look.cellOpacities, `${label}: cells`).to.not.be.empty
  look.cellOpacities.forEach((opacity: number) =>
    expect(opacity, `${label}: cell opacity`).to.be.closeTo(DIMMED_OPACITY, 0.01),
  )
  look.reviewCellOpacities.forEach((opacity: number) =>
    expect(opacity, `${label}: the Review column stays bright`).to.equal(1),
  )
}

const expectBright = (look: RowLook, label: string) => {
  expect(look.cellOpacities, `${label}: cells`).to.not.be.empty
  look.cellOpacities.forEach((opacity: number) => expect(opacity, `${label}: cell opacity`).to.equal(1))
}

const decide = async (page: Page, key: string, testId: string, counts: Record<string, number>) => {
  await rowFor(page, key).locator(`[data-testid="${testId}"]:visible`).click()
  await waitForCounts(page, counts)
  await pause(page)
}

export const openCart = async (page: Page, cart: Cart) => {
  await page.goto(`/carts/${cart.uuid}`)
  await waitForWithTimeoutMessage(
    () => page.waitForSelector(SWITCH, { state: 'attached', timeout: 20000 }),
    'Show the Review switch in the bar of the seeded demo cart.',
  )
  await waitForWithTimeoutMessage(
    () => rowFor(page, 'BC3').waitFor({ timeout: 20000 }),
    'List the seeded demo tracks in the cart.',
  )
  await pause(page)
}

// The off-state switch is a recessed track: a fill darker than the cart bar, outlined by a rim in the colour of the
// range sliders' track border (#555 in App.css, the sliders in the sorting settings), so both controls match.
const SLIDER_BORDER = 'rgb(85, 85, 85)'
export const reviewSwitchVisibleWhileOff = async ({ page }: PageContext) => {
  expect(await page.isChecked(SWITCH), 'review starts off').to.equal(false)
  const { track, rim, surface } = await switchColours(page)
  expect(luminanceOf(track), `switch track ${track} darker than the cart bar ${surface}`).to.be.below(
    luminanceOf(surface),
  )
  expect(rim, 'the switch rim matches the range slider border').to.equal(SLIDER_BORDER)
  expect(luminanceOf(rim!), `switch rim ${rim} lighter than its track ${track}`).to.be.above(luminanceOf(track))
  await pause(page, 1500)
}

// The Filter box and the Find similar button beside it stand equally tall.
export const filterAndFindSimilarShareOneHeight = async ({ page }: PageContext) => {
  expectSameHeights(await cartBarControls(page), ['filter', 'findSimilar'])
}

// While reviewing, the review tabs stand as tall as the Filter box and the Modify buttons, so the bar reads as one row,
// and the tabs sit on the Filter box's background.
export const reviewControlsShareOneHeightAndBackground = async ({ page }: PageContext) => {
  const controls = await cartBarControls(page)
  expectSameHeights(controls, ['filter', 'modifyAccepted', 'modifyRejected', 'reviewTabs', 'storeTabs'])
  expect(controls.reviewTabs!.background, 'review-state tabs on the Filter background').to.equal(
    controls.filter!.background,
  )
  expect(controls.storeTabs!.background, 'store tabs on the Filter background').to.equal(controls.filter!.background)
  await pause(page)
}

// The Settings tab rows keep their own, taller tabs (the large select buttons: 1rem of padding above and below the
// label): the cart bar's control height does not reach them.
export const settingsTabsKeepTheirHeight = async ({ page }: PageContext) => {
  await page.goto('/settings/following')
  await waitForWithTimeoutMessage(
    () => page.waitForSelector('.settings-container .select-button--container label', { timeout: 20000 }),
    'Show the Settings page tabs.',
  )
  const tabs = await page.$$eval('.settings-container .select-button--container label', (labels) =>
    labels
      .filter((label) => (label as HTMLElement).offsetParent)
      .map((label) => {
        const style = getComputedStyle(label)
        return {
          text: label.textContent.trim(),
          height: label.getBoundingClientRect().height,
          rowHeight: label.parentElement!.getBoundingClientRect().height,
          paddingTop: style.paddingTop,
          paddingBottom: style.paddingBottom,
          fontSize: parseFloat(style.fontSize),
        }
      }),
  )
  expect(tabs, 'Settings tabs').to.not.be.empty
  tabs.forEach((tab) => {
    const label = `Settings tab ${JSON.stringify(tab)}`
    expect([tab.paddingTop, tab.paddingBottom], label).to.deep.equal(['16px', '16px'])
    expect(tab.height, label).to.be.at.least(32 + tab.fontSize)
    expect(tab.rowHeight, label).to.be.above(40)
  })
  await pause(page, 1500)
}

export const turnOnReview = async ({ page }: PageContext) => {
  await page.click(`label.toggle-button:has(${SWITCH})`)
  await waitForCounts(page, { 'to-review': 7, accepted: 0, rejected: 0, all: 7 })
  expect(await page.isChecked('#cart-review-tab-all'), 'review opens on the All tab').to.equal(true)
  await pause(page)
}

export const acceptAndRejectInAllTab = async ({ page }: PageContext) => {
  await decide(page, 'BP2', 'review-accept', { 'to-review': 6, accepted: 1 })
  await decide(page, 'BP1', 'review-reject', { 'to-review': 5, rejected: 1 })
}

// In the All tab the decided tracks step back, so the ones still to review stand out.
export const decidedTracksDimmedInAllTab = async ({ page }: PageContext) => {
  const accepted = await rowLook(page, 'BP2')
  expectDimmed(accepted, 'accepted BP2')
  expect(accepted.titleDecoration, 'an accepted title is not struck through').to.equal('none')

  const rejected = await rowLook(page, 'BP1')
  expectDimmed(rejected, 'rejected BP1')
  expect(rejected.titleDecoration, 'a rejected title is struck through').to.equal('line-through')

  const toReview = await rowLook(page, 'BP3')
  expectBright(toReview, 'BP3 to review')
  expect(toReview.titleDecoration).to.equal('none')
  await pause(page, 1500)
}

export const playingAcceptedTrackIsBright = async ({ page }: PageContext) => {
  await rowFor(page, 'BP2').locator('.title-cell').click()
  await waitFor(
    page,
    ({ selector, title }) => document.querySelector(`${selector}.playing .title-cell`)?.textContent!.trim() === title,
    { selector: ROW, title: titleOf('BP2') },
    'Clicking the accepted track should play it.',
  )
  expectBright(await rowLook(page, 'BP2'), 'playing accepted BP2')
  await pause(page, 1500)
}

// Only the All tab dims: the Accepted tab lists the accepted tracks at full strength.
export const acceptedTabIsNotDimmed = async ({ page }: PageContext) => {
  await page.click('[data-testid="cart-review-tab-accepted"]')
  await waitFor(
    page,
    ({ selector, title }) =>
      document.querySelector<HTMLInputElement>('#cart-review-tab-accepted')?.checked &&
      Array.from(document.querySelectorAll(`${selector} .title-cell`)).every((c) => c.textContent!.trim() === title),
    { selector: ROW, title: titleOf('BP2') },
    'The Accepted tab lists only the accepted track.',
  )
  expectBright(await rowLook(page, 'BP2'), 'BP2 in the Accepted tab')
  await pause(page)
  await page.click('[data-testid="cart-review-tab-all"]')
  await rowFor(page, 'BP1').waitFor()
  await pause(page)
}

// Phone: the popup and its backdrop must not be trapped inside a dimmed row's cell.
const openCartPopupOf = async (page: Page, key: string) => {
  await rowFor(page, key).locator('.table-cell-button-row .button-drop_down-right').click()
  await waitForWithTimeoutMessage(
    () => page.waitForSelector('.cart-popup.popup_content', { state: 'visible', timeout: 10000 }),
    `Tapping the cart caret of ${key} should open the add-to-cart popup.`,
  )
  await pause(page, 1500)
}

const popupEffectiveOpacity = (page: Page) =>
  page.$eval('.cart-popup.popup_content', (content) => {
    let opacity = 1
    for (let el: Element | null = content; el; el = el.parentElement) opacity *= Number(getComputedStyle(el).opacity)
    return opacity
  })

// Points across the whole screen must each hit the popup or its backdrop: nothing (later rows, the player) may paint
// over either of them.
const pointsNotCovered = (page: Page) =>
  page.$eval('.cart-popup.popup_content', (content) => {
    const overlay = content.closest('.popup_container')!.nextElementSibling
    const missed = []
    for (const x of [10, Math.round(window.innerWidth / 2), window.innerWidth - 10]) {
      for (let y = 4; y < window.innerHeight; y += 20) {
        const hit = document.elementFromPoint(x, y)
        if (hit !== overlay && !content.contains(hit)) missed.push(`(${x}, ${y}): ${hit?.tagName}.${hit?.className}`)
      }
    }
    return missed
  })

const closeCartPopup = async (page: Page) => {
  await page.click('.popup--open + .popup_overlay', { position: { x: 20, y: 20 } })
  await waitForWithTimeoutMessage(
    () => page.waitForSelector('.cart-popup.popup_content', { state: 'detached', timeout: 10000 }),
    'Tapping the backdrop should close the add-to-cart popup.',
  )
  await pause(page)
}

const cartPopupOfDimmedRowCoversTheScreen =
  (key: string) =>
  async ({ page }: PageContext) => {
    expectDimmed(await rowLook(page, key), `${key} before opening its popup`)
    await openCartPopupOf(page, key)
    await assertCartPopupAnchoredBottomAndOnTop({ page })
    expect(await pointsNotCovered(page), 'the popup and its backdrop cover the whole screen').to.deep.equal([])
    expect(await popupEffectiveOpacity(page), 'the popup is drawn at full strength').to.equal(1)
    await closeCartPopup(page)
    expectDimmed(await rowLook(page, key), `${key} after closing its popup`)
  }

export const cartPopupOfRejectedRowCoversTheScreen = cartPopupOfDimmedRowCoversTheScreen('BP1')
export const cartPopupOfAcceptedRowCoversTheScreen = cartPopupOfDimmedRowCoversTheScreen('BP2')

// Desktop: the cart popup opens on hover, below its row. It must be drawn at full strength and not be painted over by
// the rows below, while merely pointing at a dimmed row leaves it dimmed.
const hoverPopupLook = (page: Page, key: string) =>
  rowFor(page, key)
    .locator('.cart-popup.popup_content')
    .evaluate((content) => {
      let opacity = 1
      for (let el: Element | null = content; el; el = el.parentElement) opacity *= Number(getComputedStyle(el).opacity)
      const rect = content.getBoundingClientRect()
      const covered = []
      for (let x = rect.left + 4; x < rect.right - 2; x += 20) {
        for (let y = rect.top + 4; y < Math.min(rect.bottom, window.innerHeight) - 2; y += 20) {
          const hit = document.elementFromPoint(x, y)
          if (!content.contains(hit))
            covered.push(`(${Math.round(x)}, ${Math.round(y)}): ${hit?.tagName}.${hit?.className}`)
        }
      }
      return { opacity, covered }
    })

const hoverCartPopupOfDimmedRow =
  (key: string) =>
  async ({ page }: PageContext) => {
    await rowFor(page, key).locator('.title-cell').hover()
    expectDimmed(await rowLook(page, key), `${key} while pointing at its title`)
    await rowFor(page, key).locator('.table-cell-button-row .button-drop_down-right').hover()
    await waitForWithTimeoutMessage(
      () => rowFor(page, key).locator('.cart-popup.popup_content').waitFor({ state: 'visible', timeout: 10000 }),
      `Pointing at the cart caret of ${key} should open the add-to-cart popup.`,
    )
    await pause(page, 1500)
    const { opacity, covered } = await hoverPopupLook(page, key)
    expect(opacity, 'the popup is drawn at full strength').to.equal(1)
    expect(covered, 'nothing paints over the popup').to.deep.equal([])
    await page.mouse.move(5, 5)
    await waitForWithTimeoutMessage(
      () => rowFor(page, key).locator('.cart-popup.popup_content').waitFor({ state: 'hidden', timeout: 10000 }),
      `Pointing away should close the add-to-cart popup of ${key}.`,
    )
    expectDimmed(await rowLook(page, key), `${key} after its popup closed`)
    await pause(page)
  }

export const hoverCartPopupOfRejectedRow = hoverCartPopupOfDimmedRow('BP1')
export const hoverCartPopupOfAcceptedRow = hoverCartPopupOfDimmedRow('BP2')
