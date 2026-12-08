#!/usr/bin/env node

// Sentry first so unhandled errors during CLI bootstrap are captured. The other
// modules are loaded with `require` below, after `init()`, so they stay behind it.
const sentry: typeof import('./sentry') = require('./sentry')
sentry.init()

const yargs: typeof import('yargs') = require('yargs')
const { hideBin }: typeof import('yargs/helpers') = require('yargs/helpers')
// open is ESM-only; require(esm) exposes the function as `default`.
const open: typeof import('open').default = require('open').default
const { login }: typeof import('./auth') = require('./auth')
const { setApiKey, getApiUrl }: typeof import('./config') = require('./config')

import type { Argv, CommandModule } from 'yargs'

const addCommands = (y: Argv, cmds: CommandModule | CommandModule[]): Argv =>
  ([] as CommandModule[]).concat(cmds).reduce((acc, cmd) => acc.command(cmd), y)

let cli: Argv = yargs(hideBin(process.argv))
  .command({
    command: 'login',
    describe: 'Log in to fomoplayer',
    handler: async () => {
      const apiUrl = getApiUrl()
      const { key } = await login(apiUrl, (url) => open(url))
      setApiKey(key, apiUrl)
      console.log(`Logged in to ${apiUrl}.`)
    },
  })
  .command({
    // Sentry instrumentation smoke test. Captures a synthetic error so the
    // operator can verify a real event reaches Sentry tagged `runtime: cli`.
    command: 'sentry-test',
    describe: false,
    handler: async () => {
      const Sentry: typeof import('@sentry/node') | null = (() => {
        try { return require('@sentry/node') } catch (_) { return null }
      })()
      const { flush } = sentry
      const err = new Error('sentry-test (cli): synthetic error for instrumentation verification')
      if (Sentry) Sentry.captureException(err)
      await flush(2000)
      console.error(err.message)
      process.exit(1)
    },
  })
  .command(require('./commands/tracks'))
  .command(require('./commands/follows'))
  .command(require('./commands/carts'))
  .command(require('./commands/ignores'))
  .command(require('./commands/notifications'))

cli = addCommands(cli, require('./commands/settings'))

cli = cli.command(require('./commands/api-keys'))

cli = addCommands(cli, require('./commands/query'))

cli
  .command(require('./commands/search'))
  .demandCommand()
  .help()
  .argv

export {}
