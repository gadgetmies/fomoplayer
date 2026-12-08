// Seeding for the front-end error demo tests: tracks to list and play (seedTracks, which branches on PREVIEW_URL), and
// three carts with known names to search for in the cart popup, created through the API with the browser session so
// the same code seeds the local backend and the deployed preview. Running it again reuses the carts by name.

import type { Cart } from 'fomoplayer_shared/types'
import type { Page } from 'playwright'
import { seedTracks } from './seed'
import { resolveTestUserId } from './test-user'
import { fetchViaBrowser, ensureOk } from './cart-similarity-seed'

const CART_NAMES = ['Errors demo Acid', 'Errors demo Breaks', 'Errors demo Ambient']

export const seedFrontErrorsViaApi = async (page: Page) => {
  const userId = await resolveTestUserId()
  await seedTracks({ userIds: [userId] })
  const carts = ensureOk('Listing carts', await fetchViaBrowser(page, '/api/me/carts')).json || []
  for (const name of CART_NAMES) {
    if (!carts.some((cart: Cart) => cart.name === name)) {
      ensureOk(
        `Creating the cart ${name}`,
        await fetchViaBrowser(page, '/api/me/carts', { method: 'POST', body: { name } }),
      )
    }
  }
}

export { CART_NAMES }
