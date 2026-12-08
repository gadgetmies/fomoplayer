import { spawnSync } from 'child_process'
import path = require('path')
import webpack = require('webpack')
import config = require('../webpack.config')

delete (config as { chromeExtensionBoilerplate?: unknown }).chromeExtensionBoilerplate

webpack(config, function (err, stats) {
  if (err) {
    console.error(err.stack || err)
    const { details } = err as Error & { details?: unknown }
    if (details) console.error(details)
    process.exit(1)
  }

  // webpack passes stats whenever err is empty; this narrows the type
  if (!stats) {
    process.exit(1)
  }

  console.log(stats.toString({ colors: true, modules: false, chunks: false, assets: false, errorDetails: true }))

  if (stats.hasErrors()) {
    process.exit(1)
  }

  const browser = process.env.BROWSER || 'chrome'
  const verifier = path.join(__dirname, 'verify-font-assets.ts')
  const result = spawnSync(process.execPath, ['--import', 'tsx', verifier, '--browser', browser], { stdio: 'inherit' })
  if (result.status !== 0) {
    process.exit(result.status || 1)
  }
})
