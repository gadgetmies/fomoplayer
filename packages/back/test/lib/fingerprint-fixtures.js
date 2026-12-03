const fs = require('fs')
const path = require('path')

// Panako fingerprints extracted offline from analyser/data/ (see
// analyser/README.md, "Fixture fingerprint re-extraction"); tests stay
// hermetic because Panako does not run.
const FIXTURE_DIR = path.join(__dirname, '../fixtures/sample-matching')

module.exports.loadFingerprints = (name) =>
  JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, `${name}.json`), 'utf8')).fingerprints
