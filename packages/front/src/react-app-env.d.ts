/// <reference types="react-scripts" />

// Plain stylesheet imports (`import './index.css'`) are side-effect imports the bundler handles.
declare module '*.css'

// A font package with no code or types: importing it only adds its stylesheet.
declare module 'typeface-lato'
