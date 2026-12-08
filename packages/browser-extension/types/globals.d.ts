// Build-time constants injected by webpack's DefinePlugin (see utils/config.ts
// and webpack.config.ts).
declare const DEFAULT_APP_URL: string
declare const PLAYER_API_URL: string
declare const PLAYER_UI_URL: string
declare const BROWSER: 'chrome' | 'firefox' | 'safari'

// The unit tests stub the WebExtensions API on `globalThis`.
declare var browser: typeof import('webextension-polyfill') | undefined

// Stylesheets and fonts are bundled by webpack (style-loader / css-loader) and have no exports.
declare module '*.css'
declare module 'typeface-lato'

interface Window {
  // Bandcamp's own page global, read from the MAIN world.
  TralbumData?: unknown
}
