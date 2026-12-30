import { Configuration, DefinePlugin, EnvironmentPlugin } from 'webpack'
import path = require('path')
import fs = require('fs')
import CopyWebpackPlugin = require('copy-webpack-plugin')
import HtmlWebpackPlugin = require('html-webpack-plugin')
import createSharedConfig = require('fomoplayer_shared/config')

import config = require('./utils/config')
import pkg = require('./package.json')

const SUPPORTED_BROWSERS = ['chrome', 'firefox', 'safari']
const browser = process.env.BROWSER || 'chrome'
if (!SUPPORTED_BROWSERS.includes(browser)) {
  throw new Error(`Unsupported BROWSER="${browser}". Expected one of: ${SUPPORTED_BROWSERS.join(', ')}.`)
}

const nodeEnv = process.env.NODE_ENV || 'development'
const sharedConfig = createSharedConfig(nodeEnv).config

const sharedConfigForEnv = Object.fromEntries(
  Object.entries(sharedConfig).filter(([, value]) => value !== undefined && value !== null),
)

const fileExtensions = ['jpg', 'jpeg', 'png', 'gif', 'eot', 'otf', 'svg', 'ttf', 'woff', 'woff2']

const buildManifest = (baseContent: Buffer) => {
  const base = JSON.parse(baseContent.toString())
  const overlayPath = path.join(__dirname, 'src', `manifest.${browser}.json`)
  const overlay = JSON.parse(fs.readFileSync(overlayPath, 'utf8'))
  const merged = deepMerge(base, overlay) as Record<string, unknown>
  return Buffer.from(
    JSON.stringify(
      {
        description: pkg.description,
        version: pkg.version,
        ...(config.EXTENSION_KEY ? { key: config.EXTENSION_KEY } : {}),
        ...merged,
      },
      null,
      2,
    ),
  )
}

const deepMerge = (a: unknown, b: unknown): unknown => {
  if (Array.isArray(a) && Array.isArray(b)) return [...a, ...b]
  if (isPlainObject(a) && isPlainObject(b)) {
    const out: Record<string, unknown> = { ...a }
    for (const [key, value] of Object.entries(b)) {
      out[key] = key in a ? deepMerge(a[key], value) : value
    }
    return out
  }
  return b
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype

const options: Configuration = {
  mode: nodeEnv === 'development' ? 'development' : 'production',
  entry: {
    popup: path.join(__dirname, 'src', 'js', 'popup.ts'),
    options: path.join(__dirname, 'src', 'js', 'options.ts'),
    background: path.join(__dirname, 'src', 'js', 'service_worker.ts'),
    'auth-callback': path.join(__dirname, 'src', 'js', 'auth-callback.ts'),
    'audio-player': path.join(__dirname, 'src', 'js', 'audio-player.ts'),
    'content-beatport': path.join(__dirname, 'src', 'js', 'content', 'beatport.ts'),
    'content-bandcamp': path.join(__dirname, 'src', 'js', 'content', 'bandcamp.ts'),
  },
  output: {
    path: path.join(__dirname, 'build', browser),
    filename: '[name].bundle.js',
    // Empty the output folder before each emit (replaces clean-webpack-plugin).
    clean: true,
  },
  module: {
    rules: [
      {
        test: /\.(sa|sc|c)ss$/,
        use: [{ loader: 'style-loader' }, { loader: 'css-loader' }],
      },
      {
        test: new RegExp('.(' + fileExtensions.join('|') + ')$'),
        type: 'asset/resource',
        generator: {
          filename: '[name][ext]',
        },
      },
      {
        test: /\.html$/,
        loader: 'html-loader',
        exclude: /node_modules/,
      },
      {
        test: /\.(js|jsx|ts|tsx)$/,
        use: [
          {
            loader: 'source-map-loader',
          },
          {
            // Strips the types and compiles JSX (tsconfig.json: "jsx": "react", the classic runtime), as Babel's
            // TypeScript and React presets did. No syntax is lowered: the target browsers run current JavaScript.
            loader: 'esbuild-loader',
            options: { target: 'esnext' },
          },
        ],
        exclude: /node_modules/,
      },
    ],
  },
  resolve: {
    extensions: fileExtensions.map((extension) => '.' + extension).concat(['.tsx', '.ts', '.jsx', '.js', '.css']),
  },
  plugins: [
    new DefinePlugin({ ...config, BROWSER: JSON.stringify(browser) }),
    new EnvironmentPlugin({
      ...sharedConfigForEnv,
      IP: sharedConfig.IP || '',
      // Sentry build-time injection: empty string means "Sentry disabled"
      // at runtime. We compute release from the manifest version so it
      // matches what ships in the extension store.
      SENTRY_DSN: process.env.SENTRY_DSN || '',
      SENTRY_ENVIRONMENT: process.env.SENTRY_ENVIRONMENT || '',
      SENTRY_RELEASE: process.env.SENTRY_RELEASE || `extension@${pkg.version}`,
    }),
    new CopyWebpackPlugin({
      patterns: [
        {
          from: 'src/manifest.base.json',
          to: 'manifest.json',
          force: true,
          transform: buildManifest,
        },
      ],
    }),
    new HtmlWebpackPlugin({
      template: path.join(__dirname, 'src', 'popup.html'),
      filename: 'popup.html',
      chunks: ['popup'],
      cache: false,
    }),
    new HtmlWebpackPlugin({
      template: path.join(__dirname, 'src', 'options.html'),
      filename: 'options.html',
      chunks: ['options'],
      cache: false,
    }),
    new HtmlWebpackPlugin({
      template: path.join(__dirname, 'src', 'auth-callback.html'),
      filename: 'auth-callback.html',
      chunks: ['auth-callback'],
      cache: false,
    }),
    new HtmlWebpackPlugin({
      template: path.join(__dirname, 'src', 'audio-player.html'),
      filename: 'audio-player.html',
      chunks: ['audio-player'],
      cache: false,
    }),
  ],
}

if (nodeEnv === 'development') {
  options.devtool = 'cheap-module-source-map'
}

export = options
