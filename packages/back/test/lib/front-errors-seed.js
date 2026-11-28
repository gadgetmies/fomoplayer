// Seeding for the front-end error demo tests: tracks to list and play (seedTracks, which branches on PREVIEW_URL), and
// three carts with known names to search for in the cart popup, created through the API with the browser session so
// the same code seeds the local backend and the deployed preview. Running it again reuses the carts by name.

const { seedTracks } = require('./seed')
const { resolveTestUserId } = require('./test-user')
const { fetchViaBrowser, ensureOk } = require('./cart-similarity-seed')

const CART_NAMES = ['Errors demo Acid', 'Errors demo Breaks', 'Errors demo Ambient']

module.exports.CART_NAMES = CART_NAMES

module.exports.seedFrontErrorsViaApi = async (page) => {
  const userId = await resolveTestUserId()
  await seedTracks({ userIds: [userId] })
  const carts = ensureOk('Listing carts', await fetchViaBrowser(page, '/api/me/carts')).json || []
  for (const name of CART_NAMES) {
    if (!carts.some((cart) => cart.name === name)) {
      ensureOk(
        `Creating the cart ${name}`,
        await fetchViaBrowser(page, '/api/me/carts', { method: 'POST', body: { name } }),
      )
    }
  }
}
