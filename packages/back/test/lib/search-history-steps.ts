import type { PageContext } from './setup'
import type { Page } from 'playwright'
import { expect } from 'chai'
import { dismissOnboarding, waitForWithTimeoutMessage } from './setup'

// Shared browser interactions/assertions for the "Back and Forward on the search" demo. Both the local (demo-test)
// and preview (demo-preview) entry files import these verbatim; the tracks are seeded the same way in both
// (seedTracks branches on PREVIEW_URL).
//
// The flow: a typed search, an artist link, the bar cleared and other words typed; then Back three times to the track
// list and Forward three times to the last search. Each step must show the terms and results of the address it lands
// on, a search seen before without asking the server again, and Back must never land on the same search.

const SEARCH_INPUT = '.menu_search .search_input_pills'
const PILLS = '.menu_search .search_pill'
const ROWS = '.tracks-table .track'

const pillTexts = (page: Page) =>
  page.$$eval(PILLS, (pills) => pills.map((pill) => pill.querySelector('.search_pill_name')!.textContent!.trim()))

const rowTitles = (page: Page) =>
  page.$$eval(`${ROWS} .title-cell`, (cells) => cells.map((cell) => cell.textContent.trim()).filter(Boolean))

// The track searches the page sends (GET <api>/tracks?q=…), counted from `start` on.
const watchTrackSearches = (page: Page) => {
  const queries: (string | null)[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (/\/tracks\/?$/.test(url.pathname) && url.searchParams.has('q')) queries.push(url.searchParams.get('q'))
  })
  return { since: (start: number) => queries.slice(start), count: () => queries.length }
}

interface SearchStep {
  query: string
  pills: string[]
  what: string
  titles?: string[]
}

const waitForSearchShown = async (page: Page, { query, pills, what }: SearchStep) => {
  await waitForWithTimeoutMessage(
    () =>
      page.waitForFunction(
        ({ query }) => new URL(window.location.href).searchParams.get('q') === query,
        { query },
        { timeout: 5000 },
      ),
    `The address shows the search for ${what}.`,
  )
  await waitForWithTimeoutMessage(
    () =>
      page.waitForFunction(
        ({ pills, pillSelector, rowSelector }) => {
          const shown = Array.from(document.querySelectorAll(pillSelector)).map((pill) =>
            pill.querySelector('.search_pill_name')!.textContent!.trim(),
          )
          return JSON.stringify(shown) === JSON.stringify(pills) && document.querySelectorAll(rowSelector).length > 0
        },
        { pills, pillSelector: PILLS, rowSelector: ROWS },
        { timeout: 5000 },
      ),
    `The search bar shows only ${JSON.stringify(pills)} and the results of ${what} are listed.`,
  ).catch(async (error) => {
    const shown = {
      url: page.url(),
      pills: await pillTexts(page),
      input: await page.locator(SEARCH_INPUT).inputValue(),
      rows: await rowTitles(page),
      info: await page.$$eval('.tracks-table-header th', (cells) => cells.map((cell) => cell.textContent.trim())),
    }
    throw new Error(`${error.message} The page shows ${JSON.stringify(shown)}`)
  })
  expect(await page.locator(SEARCH_INPUT).inputValue()).to.equal('')
}

const typeSearch = async (page: Page, words: string) => {
  const input = page.locator(SEARCH_INPUT)
  await input.click()
  await input.pressSequentially(words, { delay: 40 })
  await input.press('Enter')
}

const openTrackList = async (page: Page) => {
  await page.goto('/tracks/recent')
  await waitForWithTimeoutMessage(
    () => page.waitForSelector(ROWS, { timeout: 15000 }),
    'Load the recently added tracks before searching.',
  )
  await dismissOnboarding(page)
}

// Builds the history: track list → "noisia" → an artist → "purpose" (typed after clearing the artist from the bar).
// Returns what each step showed, for the Back and Forward checks.
const searchThreeTimes = async ({ page }: PageContext) => {
  const searches = watchTrackSearches(page)
  await openTrackList(page)
  const startLength = await page.evaluate(() => window.history.length)

  await typeSearch(page, 'noisia')
  const typed: SearchStep = { query: 'noisia', pills: ['noisia'], what: 'the typed word "noisia"' }
  await waitForSearchShown(page, typed)
  typed.titles = await rowTitles(page)
  // Enter searches once: one history entry, so the first Back leaves this search
  await page.waitForTimeout(1500)
  expect(await page.evaluate(() => window.history.length)).to.equal(startLength + 1)

  const artistLink = page.locator(`${ROWS} .artist-cell a`).first()
  const artistName = (await artistLink.innerText()).trim()
  const artistQuery = (await artistLink.getAttribute('href'))!.match(/q=(artist(?::|%3A)\d+)/)![1].replace('%3A', ':')
  await artistLink.click()
  const artist: SearchStep = { query: artistQuery, pills: [artistName], what: `the artist ${artistName}` }
  await waitForSearchShown(page, artist)
  artist.titles = await rowTitles(page)

  await page.locator('.menu_search .clear-search').first().click()
  await typeSearch(page, 'purpose')
  const retyped: SearchStep = { query: 'purpose', pills: ['purpose'], what: 'the typed word "purpose"' }
  await waitForSearchShown(page, retyped)
  retyped.titles = await rowTitles(page)

  expect(await page.evaluate(() => window.history.length)).to.equal(startLength + 3)
  return { searches, typed, artist, retyped }
}

const expectSameResults = async (page: Page, step: SearchStep) => {
  expect(await rowTitles(page), `the results of ${step.what}`).to.deep.equal(step.titles)
}

const backAndForwardShowEachSearch = async ({ page, history }: PageContext & { history: { searches: ReturnType<typeof watchTrackSearches>; typed: SearchStep; artist: SearchStep; retyped: SearchStep } }) => {
  const { searches, typed, artist, retyped } = history
  const searchesBefore = searches.count()

  await page.goBack()
  await waitForSearchShown(page, artist)
  await expectSameResults(page, artist)

  await page.goBack()
  await waitForSearchShown(page, typed)
  await expectSameResults(page, typed)

  await page.goBack()
  await waitForWithTimeoutMessage(
    () => page.waitForURL(/\/tracks\/recent/, { timeout: 5000 }),
    'Back from the first search returns to the track list.',
  )
  await waitForWithTimeoutMessage(
    () => page.waitForFunction((selector) => document.querySelectorAll(selector).length === 0, PILLS, { timeout: 5000 }),
    'The search bar is empty on the track list.',
  )
  expect(await page.locator(SEARCH_INPUT).inputValue()).to.equal('')

  await page.goForward()
  await waitForSearchShown(page, typed)
  await page.goForward()
  await waitForSearchShown(page, artist)
  await page.goForward()
  await waitForSearchShown(page, retyped)
  await expectSameResults(page, retyped)

  // Every search above was seen before: it is shown again without asking the server
  expect(searches.since(searchesBefore)).to.deep.equal([])
}

export { searchThreeTimes, backAndForwardShowEachSearch, pillTexts }
