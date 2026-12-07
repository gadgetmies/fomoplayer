#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { FomoPlayerClient } from '../src/client'
import { defineTools } from './tools'

// A missing URL or key must not stop the server: report it from every tool call
// instead, so the agent can tell the user what to set.
let client: FomoPlayerClient | null = null
let startupError: Error | null = null
try {
  client = new FomoPlayerClient()
} catch (err) {
  startupError = err as Error
}
const tools = defineTools(client as FomoPlayerClient)
const server = new Server({ name: 'fomoplayer', version: '1.0.0' }, { capabilities: { tools: {} } })

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
}))
server.setRequestHandler(CallToolRequestSchema, async ({ params: { name, arguments: args } }) => {
  const tool = tools.find((t) => t.name === name)
  if (!tool) throw new Error(`Unknown tool: ${name}`)
  if (startupError) return { content: [{ type: 'text', text: `Error: ${startupError.message}` }], isError: true }
  try {
    return { content: [{ type: 'text', text: JSON.stringify(await tool.handler(args ?? {}), null, 2) }] }
  } catch (err) {
    return { content: [{ type: 'text', text: `Error: ${(err as Error).message}` }], isError: true }
  }
})
server.connect(new StdioServerTransport()).catch((err: Error) => { process.stderr.write(`MCP error: ${err.message}\n`); process.exit(1) })
