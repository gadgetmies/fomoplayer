import * as fs from 'fs'
import * as path from 'path'

// Panako fingerprints extracted offline from analyser/data/ (see
// analyser/README.md, "Fixture fingerprint re-extraction"); tests stay
// hermetic because Panako does not run.
const FIXTURE_DIR = path.join(__dirname, '../fixtures/sample-matching')

export const loadFingerprints = (name: string) =>
  JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, `${name}.json`), 'utf8')).fingerprints
