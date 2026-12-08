import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawn } from 'child_process'
import { expect } from 'chai'
import { test } from 'cascade-test'

// Each run stores its keys in its own temporary directory, never in the user's config.
const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fomoplayer-cli-config-'))
process.env.FOMOPLAYER_CONFIG_DIR = configDir
delete process.env.FOMOPLAYER_API_KEY
// The config module reads FOMOPLAYER_CONFIG_DIR when it loads, so it is required after the variable is set.
const { getApiKey, setApiKey, clearApiKey, getApiUrl }: typeof import('../src/config') = require('../src/config')
const { FomoPlayerClient }: typeof import('../src/client') = require('../src/client')

const LOCAL = 'http://localhost:4003/api'
const PRODUCTION = 'https://fomoplayer.com/api'

const withEnv = async <T>(vars: Record<string, string | undefined>, fn: () => T | Promise<T>): Promise<T> => {
  const saved: Record<string, string | undefined> = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]))
  for (const [k, v] of Object.entries(vars)) v === undefined ? delete process.env[k] : (process.env[k] = v)
  try {
    return await fn()
  } finally {
    for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v)
  }
}

// Starts the MCP server with the given environment, calls one tool and returns the result.
const callMcpTool = (env: Record<string, string>, name: string) =>
  new Promise<{ isError?: boolean; content: { text: string }[] }>((resolve, reject) => {
    const child = spawn(process.execPath, [path.resolve(__dirname, '../bin/fomo-mcp-server.js')], {
      env: { PATH: process.env.PATH as string, FOMOPLAYER_CONFIG_DIR: configDir, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let out = ''
    const timer = setTimeout(() => { child.kill(); reject(new Error('MCP server did not answer')) }, 10000)
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk
      for (const line of out.split('\n')) {
        let msg: { id?: number; result?: never }
        try { msg = JSON.parse(line) } catch { continue }
        if (msg.id === 2) { clearTimeout(timer); child.kill(); resolve(msg.result as never) }
      }
    })
    child.on('exit', (code: number | null) => { if (code && code !== 0) { clearTimeout(timer); reject(new Error(`MCP server exited with ${code}`)) } })
    const send = (msg: Record<string, unknown>) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`)
    send({ id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } } })
    send({ method: 'notifications/initialized' })
    send({ id: 2, method: 'tools/call', params: { name, arguments: {} } })
  })

test({
  teardown: async () => fs.rmSync(configDir, { recursive: true, force: true }),
  'a key is stored for each API URL, so local and production logins coexist': async () => {
    setApiKey('fp_local', LOCAL)
    setApiKey('fp_production', PRODUCTION)
    expect(getApiKey(LOCAL)).to.equal('fp_local')
    expect(getApiKey(PRODUCTION)).to.equal('fp_production')
    clearApiKey(LOCAL)
    expect(getApiKey(LOCAL)).to.equal(null)
    expect(getApiKey(PRODUCTION)).to.equal('fp_production')
  },
  'FOMOPLAYER_API_KEY overrides the stored key': async () =>
    withEnv({ FOMOPLAYER_API_KEY: 'fp_from_env' }, () => {
      expect(getApiKey(PRODUCTION)).to.equal('fp_from_env')
    }),
  'an unexpanded variable in place of the URL is rejected with its text': async () =>
    withEnv({ FOMOPLAYER_API_URL: '${FOMOPLAYER_PRODUCTION_API_URL}' }, () => {
      expect(getApiUrl).to.throw('${FOMOPLAYER_PRODUCTION_API_URL}')
    }),
  'a request without a key says which URL to log in to and sends nothing': async () => {
    const originalFetch = globalThis.fetch
    let fetched = false
    globalThis.fetch = (async () => { fetched = true }) as unknown as typeof fetch
    try {
      const client = new FomoPlayerClient({ apiUrl: 'http://localhost:9/api' })
      let thrown: Error | null = null
      try { await client.get('/me/tracks') } catch (err) { thrown = err as Error }
      expect(thrown?.message).to.include('Not logged in to http://localhost:9/api')
      expect(fetched).to.equal(false)
    } finally {
      globalThis.fetch = originalFetch
    }
  },
  'the MCP server starts without a URL and reports what to set': async () => {
    const result = await callMcpTool({}, 'list_carts')
    expect(result.isError).to.equal(true)
    expect(result.content[0].text).to.include('FOMOPLAYER_API_URL must be set')
  },
})
