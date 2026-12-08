import WebpackDevServer from 'webpack-dev-server'
import webpack = require('webpack')
import path = require('path')
import webPackConfigBase = require('../webpack.config')
import config = require('./config')

// The dev server adds the hot-reload entries, so the config is widened to what it mutates.
const webPackConfig = webPackConfigBase as webpack.Configuration & {
  chromeExtensionBoilerplate?: { notHotReload?: string[] }
  entry: Record<string, string | string[]>
}

const options = webPackConfig.chromeExtensionBoilerplate || {}
const excludeEntriesToHotReload = options.notHotReload || []
const port = config.PORT

for (const entryName in webPackConfig.entry) {
  if (excludeEntriesToHotReload.indexOf(entryName) === -1) {
    webPackConfig.entry[entryName] = ([
      // webpack-dev-server 6 only exports ./client/*, and its client reads these query params.
      `webpack-dev-server/client/index.js?protocol=ws:&hostname=localhost&port=${port}&pathname=/ws&logging=info`,
      'webpack/hot/dev-server',
    ] as string[]).concat(webPackConfig.entry[entryName])
  }
}

webPackConfig.plugins = [new webpack.HotModuleReplacementPlugin()].concat((webPackConfig.plugins || []) as webpack.WebpackPluginInstance[])

delete webPackConfig.chromeExtensionBoilerplate

const compiler = webpack(webPackConfig)

const server = new WebpackDevServer(
  {
    server: 'http',
    hot: false,
    client: false,
    host: 'localhost',
    port: port,
    static: {
      directory: path.join(__dirname, '../build'),
    },
    devMiddleware: {
      publicPath: `http://localhost:${port}/`,
      writeToDisk: true,
    },
    headers: {
      'Access-Control-Allow-Origin': '*',
    },
    allowedHosts: 'all',
  },
  compiler,
)

if (process.env.NODE_ENV === 'development' && (module as any).hot) {
  // module.hot is webpack's runtime API; node's Module type does not declare it (and it is undefined under node).
  ;(module as any).hot.accept()
}

;(async () => {
  await server.start()
})()
