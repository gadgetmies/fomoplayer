import type { PageContext } from './setup'
import type { Page } from 'playwright'
import { expect } from 'chai'
import { dismissOnboarding, waitForWithTimeoutMessage } from './setup'
import { followedArtistName } from './follow-popup-seed'
import { ONE_PLAYER_TITLES } from './one-player-seed'
import { SAMPLE_FILENAME, SAMPLE_MATCH_OFFSET_SECONDS } from './notifications-page-seed'

// Shared browser interactions/assertions for the notifications-page demo. The preview (demo-preview) entry runs the
// common steps; the local (demo-test) entry runs the same steps plus the ones that need DB-seeded notification events.

const DEMO_SEARCH = 'notifications page demo'
const audioTime = (page: Page) => page.$eval('audio', (audio) => audio.currentTime)
const audioIsPlaying = (page: Page) =>
  page.waitForFunction(
    () => {
      const audio = document.querySelector('audio')
      return audio && !audio.paused && audio.currentTime > 0.5
    },
    null,
    { timeout: 20000 },
  )

const openNotificationsFromTopBar = async (page: Page) => {
  await page.goto('/tracks/recent')
  await waitForWithTimeoutMessage(
    () => page.waitForSelector('a[href="/notifications/activity"]', { timeout: 20000 }),
    'The top bar should link to Notifications.',
  )
  await dismissOnboarding(page)
  await page.locator('a[href="/notifications/activity"]').first().click()
  await page.waitForSelector('.notifications-page', { state: 'visible', timeout: 10000 })
}

const assertActivityTabOpens = async ({ page }: PageContext) => {
  expect(page.url()).to.match(/\/notifications\/activity$/)
  // No page heading: the tabs sit in a bar like the cart controls above the cart track list
  expect(await page.locator('.notifications-page h2').count()).to.equal(0)
  await page.waitForSelector('.notifications-top_bar.top-bar .notifications-tabs', { state: 'visible', timeout: 5000 })
  const selected = await page.locator('.notifications-tabs [aria-selected="true"]').textContent()
  expect(selected).to.match(/^Activity/)
  // Either the feed or the explanation of where notifications come from
  await page.waitForSelector('.notifications-activity, .notifications-empty', { timeout: 10000 })
}

const openTab = async (page: Page, label: string) => {
  await page.locator('.notifications-tabs a', { hasText: label }).click()
  await page.waitForSelector(`.notifications-tabs [aria-selected="true"]:has-text("${label}")`, { timeout: 5000 })
}

// Without a verified email nothing can be subscribed: the search, Add, upload and the Following bells are disabled
const assertSubscribingNeedsVerifiedEmail = async ({ page }: PageContext) => {
  await page.goto('/notifications/subscriptions')
  await page.waitForSelector('.notifications-add-search', { state: 'visible', timeout: 10000 })
  await page.waitForSelector('.notifications-email-required', { state: 'visible', timeout: 5000 })
  expect(await page.locator('.notifications-add-search input').isDisabled()).to.equal(true)
  expect(await page.locator('.notifications-add-search_button').isDisabled()).to.equal(true)

  await openTab(page, 'Samples')
  await page.waitForSelector('.notifications-email-required', { state: 'visible', timeout: 5000 })
  expect(await page.locator('button.notifications-upload').isDisabled()).to.equal(true)

  await page.locator('a[href="/settings/following"]').first().click()
  const bell = page
    .locator('.follow-list li', { hasText: followedArtistName })
    .first()
    .locator('button.followed-item_bell')
  await bell.waitFor({ state: 'visible', timeout: 10000 })
  expect(await bell.isDisabled()).to.equal(true)
  expect(await bell.getAttribute('title')).to.contain('Verify your email')
  await page.locator('a[href="/notifications/activity"]').first().click()
}

// Adds a subscription through the search bar's suggestions, as in the top bar, then removes it
const assertSubscriptionsAddAndRemove = async ({ page }: PageContext) => {
  await page.goto('/notifications/subscriptions')
  await page.waitForSelector('.notifications-add-search', { state: 'visible', timeout: 10000 })
  const input = page.locator('.notifications-add-search input')

  // A plain text search, added with Enter
  await input.fill(DEMO_SEARCH)
  await input.press('Enter')
  const search = page.locator('.notifications-subscription', { hasText: DEMO_SEARCH })
  await waitForWithTimeoutMessage(
    () => search.waitFor({ state: 'visible', timeout: 10000 }),
    'An added search should appear under Searches.',
  )

  // An unknown artist: the popup searches straight away, then says nothing matches, and nothing can be added
  await input.pressSequentially('artist:Nosuchartistatall', { delay: 30 })
  const status = page.locator('[data-testid="entity-search-status"]')
  await status.waitFor({ state: 'visible', timeout: 5000 })
  await page.waitForFunction(
    () => document.querySelector('[data-testid="entity-search-status"]')?.textContent.includes('No artists match'),
    null,
    { timeout: 10000 },
  )
  expect(await page.locator('.notifications-add-search_button').isDisabled()).to.equal(true)
  await input.press('Enter')
  expect(await page.locator('.notifications-subscription', { hasText: 'Nosuchartistatall' }).count()).to.equal(0)
  await input.fill('')

  // A known artist picked from the suggestions is subscribed to at once. Names match whole words, as in the top bar.
  await input.pressSequentially(`artist:${followedArtistName}`, { delay: 50 })
  const suggestion = page.locator('.notifications-add-search .search_genre_option', { hasText: followedArtistName })
  await waitForWithTimeoutMessage(
    () => suggestion.first().waitFor({ state: 'visible', timeout: 10000 }),
    `Typing artist:${followedArtistName} should suggest ${followedArtistName}.`,
  )
  await suggestion.first().click()
  const artist = page.locator('[data-group="artists"] .notifications-subscription', { hasText: followedArtistName })
  await waitForWithTimeoutMessage(
    () => artist.waitFor({ state: 'visible', timeout: 10000 }),
    `${followedArtistName} should appear under Artists by name.`,
  )

  // The filter pill turns into a field; filtering hides the subscriptions that don't match
  await page.locator('.notifications-subscription-filter button', { hasText: 'Filter' }).click()
  const filterInput = page.locator('.notifications-subscription-filter input')
  await filterInput.waitFor({ state: 'visible', timeout: 5000 })
  expect(await filterInput.evaluate((el) => el === document.activeElement)).to.equal(true)
  await filterInput.fill(followedArtistName.slice(0, 4))
  await search.waitFor({ state: 'detached', timeout: 5000 })
  expect(await artist.isVisible()).to.equal(true)
  await filterInput.press('Escape')
  await search.waitFor({ state: 'visible', timeout: 5000 })

  // Left empty, the field turns back into the pill when it loses focus
  await page.locator('.notifications-subscription-filter button', { hasText: 'Filter' }).click()
  await filterInput.waitFor({ state: 'visible', timeout: 5000 })
  await page.locator('.notifications-page .notifications-hint').first().click()
  await page.locator('.notifications-subscription-filter button', { hasText: 'Filter' }).waitFor({ timeout: 5000 })

  // Each pill's bell shows "subscribed" and, on hover, the bell-slash a click switches to; the click unsubscribes
  for (const item of [search, artist]) {
    const bell = item.locator('button.followed-item_bell')
    expect(await bell.getAttribute('aria-label')).to.match(/^Unsubscribe from /)
    const visibleIcon = () =>
      bell.evaluate(
        (el) => [...el.querySelectorAll('svg')].find((svg) => getComputedStyle(svg).display !== 'none')?.dataset.icon,
      )
    expect(await visibleIcon()).to.equal('bell')
    await bell.hover()
    expect(await visibleIcon()).to.equal('bell-slash')
    await bell.click()
    await waitForWithTimeoutMessage(
      () => item.waitFor({ state: 'detached', timeout: 10000 }),
      'Unsubscribing should remove the subscription.',
    )
  }
}

const assertFollowingBellSubscribesArtist = async ({ page }: PageContext) => {
  await page.locator('a[href="/settings/following"]').first().click()
  await page.waitForSelector('.settings-container', { state: 'visible', timeout: 10000 })
  const bell = page
    .locator('.follow-list li', { hasText: followedArtistName })
    .first()
    .locator('button.followed-item_bell')
  await waitForWithTimeoutMessage(
    () => bell.waitFor({ state: 'visible', timeout: 10000 }),
    `The followed artist ${followedArtistName} should have a notify bell.`,
  )
  if ((await bell.getAttribute('aria-pressed')) === 'true') {
    await bell.click()
    await page.waitForFunction((el) => el.getAttribute('aria-pressed') === 'false', await bell.elementHandle())
  }
  await bell.click()
  await page.waitForFunction((el) => el.getAttribute('aria-pressed') === 'true', await bell.elementHandle(), {
    timeout: 10000,
  })

  // The artist now shows under Notifications › Subscriptions › Artists; turn it off again from there
  await page.locator('a[href="/notifications/activity"]').first().click()
  await openTab(page, 'Subscriptions')
  const item = page.locator('.notifications-subscription', { hasText: followedArtistName })
  await waitForWithTimeoutMessage(
    () => item.waitFor({ state: 'visible', timeout: 10000 }),
    `${followedArtistName} should be listed under Artists after turning on its bell.`,
  )
  await item.locator('button').click()
  await item.waitFor({ state: 'detached', timeout: 10000 })
}

// Local only (the preview has storage, so the upload would succeed): a failed upload shows its error inline and the
// playing track keeps playing
const assertFailedUploadKeepsPlaying = async ({ page }: PageContext) => {
  await page.locator('a[href="/notifications/activity"]').first().click()
  const row = page.locator('.notifications-activity tbody tr').first()
  await row.waitFor({ state: 'visible', timeout: 10000 })
  await row.click()
  await waitForWithTimeoutMessage(() => audioIsPlaying(page), 'Clicking an Activity row should play its track.')
  await openTab(page, 'Samples')
  await page.locator('.notifications-page input[type="file"]').setInputFiles({
    name: 'failing-upload.mp3',
    mimeType: 'audio/mpeg',
    buffer: Buffer.from('not really audio'),
  })
  await waitForWithTimeoutMessage(
    () => page.waitForSelector('.notifications-error', { state: 'visible', timeout: 10000 }),
    'A failed upload should show its error on the page.',
  )
  const before = await audioTime(page)
  await page.waitForTimeout(1500)
  expect(await page.$eval('audio', (a) => a.paused)).to.equal(false)
  expect(await audioTime(page)).to.be.greaterThan(before)
}

const assertSettingsEmailTab = async ({ page }: PageContext) => {
  await page.locator('a[href="/settings/following"]').first().click()
  await page.locator('label[for="settings-state-email"]').click()
  await page.waitForURL(/\/settings\/email$/, { timeout: 5000 })
  expect(await page.locator('label[for="settings-state-email"]').textContent()).to.equal('Email')
  await page.waitForSelector('input[type="email"]', { state: 'visible', timeout: 5000 })
  expect(await page.locator('.settings-email-pointer a').getAttribute('href')).to.equal('/notifications/subscriptions')
}

// Local only: needs DB-seeded events
const assertUnreadBadge =
  (expected: number) =>
  async ({ page }: PageContext) => {
    await page.goto('/tracks/recent')
    try {
      await page.waitForFunction(
        (count) => document.querySelector('[data-testid="notifications-unread-count"]')?.textContent === String(count),
        expected,
        { timeout: 15000 },
      )
    } catch {
      const api = await page.evaluate(async () => {
        const r = await fetch('/api/me/notifications/events/unread-count', { credentials: 'same-origin' })
        return `${r.status} ${await r.text()}`
      })
      const badge = await page
        .locator('[data-testid="notifications-unread-count"]')
        .textContent({ timeout: 1000 })
        .catch(() => 'none')
      throw new Error(`The bell should show ${expected} unread notifications; badge: ${badge}, API: ${api}`)
    }
  }

// Activity rows are the main track list's rows; an unread one shows the New indicator
const unreadActivityRows = '.notifications-activity tbody tr.track:has(.track-new-indicator)'

// Local only: the Activity list has the main track list's columns plus Why, which on mobile is a line in the details
const assertActivityListsWhy = async ({ page }: PageContext) => {
  await page.locator('a[href="/notifications/activity"]').first().click()
  const row = page.locator('.notifications-activity tbody tr.track').first()
  await row.waitFor({ state: 'visible', timeout: 10000 })
  for (const cell of ['.artist-cell', '.title-cell', '.label-cell', '.cart-cell', '.open-cell']) {
    expect(await row.locator(cell).count(), `Activity rows should have the track list's ${cell}`).to.be.greaterThan(0)
  }
  const header = page.locator('.notifications-activity .tracks-table-header-columns')
  const mobile = (page.viewportSize()?.width ?? 1280) <= 768
  const why = row.locator(mobile ? '.why-cell--inline' : '.why-cell--column')
  expect(await why.isVisible()).to.equal(true)
  expect(await why.textContent()).to.match(/^(Artist|Label|Search|Sample match) · /)
  if (!mobile) expect(await header.locator('.why-cell--column').textContent()).to.equal('Why')
}

// Local only: Mark all heard reads every notification
const assertMarkAllHeard = async ({ page }: PageContext) => {
  await page.locator('a[href="/notifications/activity"]').first().click()
  const button = page.locator('.notifications-top_bar button', { hasText: 'Mark all heard' })
  await button.waitFor({ state: 'visible', timeout: 10000 })
  if ((await page.locator(unreadActivityRows).count()) === 0) return
  await button.click()
  await waitForWithTimeoutMessage(
    () => page.locator(unreadActivityRows).first().waitFor({ state: 'detached', timeout: 10000 }),
    'Mark all heard should clear the New indicators.',
  )
  expect(await button.isDisabled()).to.equal(true)
  await page.waitForFunction(() => !document.querySelector('[data-testid="notifications-unread-count"]'), null, {
    timeout: 15000,
  })
}

const unreadCount = (page: Page) =>
  page.$eval('[data-testid="notifications-unread-count"]', (el) => Number(el.textContent)).catch(() => 0)

const assertPlayingActivityRowReadsIt = async ({ page }: PageContext) => {
  await page.locator('a[href="/notifications/activity"]').first().click()
  const row = page.locator(unreadActivityRows).first()
  await row.waitFor({ state: 'visible', timeout: 10000 })
  const before = await unreadCount(page)
  await row.click()
  await waitForWithTimeoutMessage(() => audioIsPlaying(page), 'Clicking an Activity row should play its track.')
  // Activity is on screen, so the player does not link back to it
  expect(await page.locator('.preview_details_wrapper .preview_playing-from').count()).to.equal(0)
  await waitForWithTimeoutMessage(
    () =>
      page.waitForFunction(
        (previous) =>
          Number(document.querySelector('[data-testid="notifications-unread-count"]')?.textContent || 0) < previous,
        before,
        { timeout: 15000 },
      ),
    'Playing an unread notification should lower the unread count.',
  )
}

// Local only: needs a DB-seeded sample. An uploaded sample has no duration; the player shows '-' for it instead of
// crashing, and the page still renders after a reload, which restores the sample as the current track.
const previewDuration = (page: Page) =>
  page.evaluate(() => {
    const label = [...document.querySelectorAll('.preview_label')].find((el) => el.textContent.startsWith('Duration'))
    return label?.nextElementSibling?.textContent ?? null
  })

const assertPlayingSampleShowsNoDuration = async ({ page }: PageContext) => {
  await openTab(page, 'Samples')
  await page.locator(`button[aria-label="Play ${SAMPLE_FILENAME}"]`).click()
  await waitForWithTimeoutMessage(
    () => page.waitForSelector(`.preview_title:has-text("${SAMPLE_FILENAME}")`, { timeout: 10000 }),
    'Clicking Play on a sample should show it in the player.',
  )
  expect(await previewDuration(page)).to.equal('-')

  await page.reload()
  await waitForWithTimeoutMessage(
    () => page.waitForSelector(`.preview_title:has-text("${SAMPLE_FILENAME}")`, { timeout: 15000 }),
    'The player should still render after a reload with the sample as the current track.',
  )
  await page.waitForSelector('.notifications-samples', { state: 'visible', timeout: 10000 })
  expect(await previewDuration(page)).to.equal('-')
}

const assertSampleMatchPlaysFromMatch = async ({ page }: PageContext) => {
  await openTab(page, 'Samples')
  const sample = page.locator('.notifications-sample', {
    has: page.locator('.notifications-sample_name', { hasText: SAMPLE_FILENAME }),
  })
  const toggle = sample.locator('.notifications-sample_toggle')
  await toggle.waitFor({ state: 'visible', timeout: 10000 })
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
  // Matches are rows of the main track list, where and at what tempo the sample was found in the Match column
  const matchRow = sample.locator('table.tracks-table.notifications-matches > tbody > tr.track').first()
  await waitForWithTimeoutMessage(
    () => matchRow.waitFor({ state: 'visible', timeout: 10000 }),
    'The open sample should list its match as a track list row.',
  )
  expect(await matchRow.locator('.why-cell--column .notifications-match_info .tempo').textContent()).to.equal('±0.0 %')
  await matchRow.click()

  try {
    await page.waitForFunction(
      (offset) => {
        const audio = document.querySelector('audio')
        return audio && !audio.paused && audio.currentTime >= offset
      },
      SAMPLE_MATCH_OFFSET_SECONDS,
      { timeout: 20000 },
    )
  } catch {
    const state = await page.$eval('audio', (a) => ({
      t: a.currentTime,
      paused: a.paused,
      src: a.currentSrc,
      ready: a.readyState,
    }))
    throw new Error(`The match should start where the sample matched; audio: ${JSON.stringify(state)}`)
  }

  // The player shows the match like any other track: no sample details or A/B controls
  const details = page.locator('.preview_details_wrapper')
  expect(await details.locator('.preview_ab').count()).to.equal(0)
  const text = await details.textContent()
  expect(text).not.to.include('Matched at')
  expect(text).not.to.include(SAMPLE_FILENAME)
  expect(await details.locator('.preview_label', { hasText: 'Labels:' }).count()).to.equal(1)
}

// The cart button in the player panel above the Notifications page works for whatever is playing, whether the track
// was started from an Activity row or from a track list in another view: it adds the track to the default cart and
// removes it again.
const panelCartButton = '.player-collection-wrapper .preview_actions_wrapper .button-drop_down-left'

const assertPanelCartButtonToggles = async (page: Page, message: string, afterEachClick: () => unknown = async () => {}) => {
  const button = page.locator(panelCartButton)
  await button.waitFor({ state: 'visible', timeout: 10000 })
  await waitForWithTimeoutMessage(
    () => page.waitForFunction((selector) => !document.querySelector<HTMLButtonElement>(selector)?.disabled, panelCartButton, {
      timeout: 10000,
    }),
    message,
  )
  const before = await button.getAttribute('title')
  const waitForTitle = (changed: boolean) =>
    page.waitForFunction(
      ({ selector, before, changed }) => {
        const element = document.querySelector<HTMLButtonElement>(selector)
        return element && !element.disabled && (element.getAttribute('title') !== before) === changed
      },
      { selector: panelCartButton, before, changed },
      { timeout: 10000 },
    )
  await button.click()
  await waitForWithTimeoutMessage(
    () => waitForTitle(true),
    'Clicking the cart button should add the playing track to (or remove it from) the default cart.',
  )
  await afterEachClick()
  await button.click()
  await waitForWithTimeoutMessage(
    () => waitForTitle(false),
    'Clicking the cart button again should undo the change.',
  )
  await afterEachClick()
}

// Waits for the player to show the track rather than for audio, which the cart button does not depend on
const waitForPlayerTitle = (page: Page, title: string, message: string) =>
  waitForWithTimeoutMessage(
    () => page.waitForSelector(`.preview_title:has-text("${title}")`, { timeout: 10000 }),
    message,
  )

const assertCartButtonWorksForTrackFromOtherView = async ({ page }: PageContext) => {
  const [title] = ONE_PLAYER_TITLES
  await page.goto('/tracks/recent')
  const row = page.locator(`.tracks-table .track:has-text("${title}")`).first()
  await row.waitFor({ state: 'visible', timeout: 20000 })
  await dismissOnboarding(page)
  await row.click()
  await waitForPlayerTitle(page, title, 'Clicking a row in Recent should load its track in the player.')
  await page.locator('a[href="/notifications/activity"]').first().click()
  await page.waitForSelector('.notifications-page', { state: 'visible', timeout: 10000 })
  await assertPanelCartButtonToggles(
    page,
    'On the Notifications page the cart button should be enabled for a track started from the Recent list.',
  )
}

// Local only: needs DB-seeded notification events
const assertCartButtonWorksForActivityRow = async ({ page }: PageContext) => {
  await page.locator('a[href="/notifications/activity"]').first().click()
  const row = page.locator('.notifications-activity tbody tr.track').first()
  await row.waitFor({ state: 'visible', timeout: 10000 })
  await row.click()
  // The player does not name its source on the page the track was played from, so wait for the row to be the playing one
  await waitForWithTimeoutMessage(
    () =>
      page.waitForSelector('.notifications-activity tbody tr.track.playing', { state: 'visible', timeout: 10000 }),
    'Clicking an Activity row should load its track in the player.',
  )
  // The playing row below shows the same cart state as the player after each click
  const rowCartButton = '.notifications-activity tbody tr.track.playing .button-drop_down-left'
  const rowMatchesPlayer = () =>
    waitForWithTimeoutMessage(
      () =>
        page.waitForFunction(
          ({ panel, row }) =>
            document.querySelector(row)?.getAttribute('title') === document.querySelector(panel)?.getAttribute('title'),
          { panel: panelCartButton, row: rowCartButton },
          { timeout: 10000 },
        ),
      'The playing Activity row should show the cart change made in the player.',
    )
  await assertPanelCartButtonToggles(
    page,
    'On the Notifications page the cart button should be enabled for a track played from Activity.',
    rowMatchesPlayer,
  )
}

export {
  openNotificationsFromTopBar,
  assertActivityTabOpens,
  assertSubscribingNeedsVerifiedEmail,
  assertFailedUploadKeepsPlaying,
  assertSubscriptionsAddAndRemove,
  assertFollowingBellSubscribesArtist,
  assertSettingsEmailTab,
  assertUnreadBadge,
  assertPlayingActivityRowReadsIt,
  assertActivityListsWhy,
  assertMarkAllHeard,
  assertSampleMatchPlaysFromMatch,
  assertPlayingSampleShowsNoDuration,
  assertCartButtonWorksForTrackFromOtherView,
  assertCartButtonWorksForActivityRow,
}
