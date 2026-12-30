import './sentry'
import '../css/popup.css'
import '../css/shared.css'
import React from 'react'
import { createRoot } from 'react-dom/client'
import Root from './popup/Root'
import 'typeface-lato'

createRoot(window.document.getElementById('popup-container')!).render(React.createElement(Root, {}))
