import path from 'path'
import dotenv from 'dotenv'
import { expect } from 'chai'
import { test } from 'cascade-test'
import type { TestContext } from 'cascade-test'
import { FomoPlayerClient } from '../../src/client'
import { defineTools } from '../../mcp/tools'

// The back end is still JavaScript, so its helpers are loaded without types.
dotenv.config({ path: path.resolve(__dirname, '../../../back/.env.test') })
const { startServer } = require('../../../back/test/lib/server')
const { createTestApiKey } = require('../../../back/test/lib/api-key')

type Tool = ReturnType<typeof defineTools>[number]

test({
  setup: async () => {
    const { server, port } = await startServer()
    const apiUrl = `http://localhost:${port}/api`
    const { raw: apiKey } = await createTestApiKey()
    const client = new FomoPlayerClient({ apiUrl, apiKey })
    const tools = defineTools(client)
    return { server, tools }
  },
  teardown: async ({ server }: TestContext = {}) => { server.kill() },
  'get_schema returns table definitions': async ({ tools }: TestContext = {}) => {
    const schema = await tools.find((t: Tool) => t.name === 'get_schema').handler({})
    expect(schema).to.have.property('track')
  },
  'execute_query rejects non-SELECT': async ({ tools }: TestContext = {}) => {
    let thrown: Error | null = null
    try { await tools.find((t: Tool) => t.name === 'execute_query').handler({ sql: 'DELETE FROM track' }) }
    catch (err) { thrown = err as Error }
    expect(thrown).to.be.instanceOf(Error)
    expect(thrown!.message).to.include('SELECT')
  },
  'get_tracks returns the track lists': async ({ tools }: TestContext = {}) => {
    const d = await tools.find((t: Tool) => t.name === 'get_tracks').handler({ limit: 5 })
    expect(d.lists).to.have.all.keys('new', 'heard', 'recentlyAdded')
    expect(d.lists.new.page).to.include({ offset: 0, limit: 5 })
    expect(d.meta).to.have.all.keys('totalTracks', 'notHeardBefore')
  },
  'list_carts returns array': async ({ tools }: TestContext = {}) => {
    const d = await tools.find((t: Tool) => t.name === 'list_carts').handler({})
    expect(d).to.be.an('array')
  },
  'search for tracks returns the matching tracks': async ({ tools }: TestContext = {}) => {
    const d = await tools.find((t: Tool) => t.name === 'search').handler({ type: 'tracks', query: 'noisia' })
    expect(d).to.be.an('array')
  },
})
