#!/usr/bin/env node
'use strict'
// Runs the MCP server from its TypeScript sources: tsx compiles them on load.
require('tsx/cjs/api').register()
require('../mcp/server')
