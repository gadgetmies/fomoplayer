## RENAMED Requirements

- FROM: `### Requirement: The tracklist builder MUST match windows against production read-only`
- TO: `### Requirement: The tracklist builder MUST match windows against the local fingerprint database read-only`

## MODIFIED Requirements

### Requirement: The tracklist builder MUST match windows against the local fingerprint database read-only

`packages/back/scripts/dj-set/tracklist.js` MUST slice the set fingerprints
into overlapping windows and run the shared tempo-aware matcher for each
window, keeping every candidate above the peak floor and caching window
results locally. The preview fingerprint rows sharing a hash with the set
MUST be copied from the local fingerprint database
(`LOCAL_FINGERPRINT_DATABASE_URL`, default
`postgres://localhost:55451/fomoplayer_fingerprints`) inside a read-only
session into a local mirror database, and the windows MUST be matched against
the mirror. `DATABASE_URL` MUST NOT be needed.

#### Scenario: Read-only session

- **WHEN** the builder connects to the local fingerprint database
- **THEN** every query there runs with `default_transaction_read_only = on`
  and the builder aborts if the session is not read-only

#### Scenario: Cached rerun

- **WHEN** the builder is rerun with the same set and matcher parameters
- **THEN** no hash is fetched from the fingerprint database again and no
  window is matched again
