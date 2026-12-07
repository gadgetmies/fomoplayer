#!/usr/bin/env node
const originalConsoleLog = console.log
console.log = () => {}
// TODO(types): broken before the conversion too: ./index.js exports an object, not a function, so this throws.
const shared = require('./index.js')(process.env.NODE_ENV)
console.log = originalConsoleLog

console.log(shared.config.FRONTEND_PORT)
