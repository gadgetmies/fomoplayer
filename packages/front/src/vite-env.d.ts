/// <reference types="vite/client" />

// The build and start scripts of this package pass the deployment's values on as REACT_APP_* variables
// (see `envPrefix` in vite.config.mts); this is the full list the code reads.
interface ImportMetaEnv {
  readonly REACT_APP_ENV?: string
  readonly REACT_APP_API_URL?: string
  readonly REACT_APP_FRONTEND_URL?: string
  readonly REACT_APP_PREVIEW_ENV?: string
  readonly REACT_APP_SENTRY_RELEASE?: string
  readonly REACT_APP_SENTRY_DSN?: string
  readonly REACT_APP_SENTRY_ENVIRONMENT?: string
  readonly REACT_APP_GIT_SHA?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

// Plain stylesheet imports (`import './index.css'`) are side-effect imports the bundler handles.
declare module '*.css'

// A font package with no code or types: importing it only adds its stylesheet.
declare module 'typeface-lato'
