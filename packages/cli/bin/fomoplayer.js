#!/usr/bin/env node
'use strict'
// Runs the CLI from its TypeScript sources: tsx compiles them on load.
require('tsx/cjs/api').register()
require('../src/index')
