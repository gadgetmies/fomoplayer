const timeout = require('connect-timeout')

// Requests are answered with a 503 after 25 s. (Fingerprint uploads, which once
// needed longer, no longer reach the backend: the analyser keeps fingerprints
// in its local database.)
const DEFAULT_TIMEOUT = '25s'

const createRequestTimeout = ({ defaultTimeout = DEFAULT_TIMEOUT } = {}) => timeout(defaultTimeout)

module.exports = { createRequestTimeout }
