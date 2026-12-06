## RENAMED Requirements

- FROM: `### Requirement: Manual parity test MUST compare the Python scorer against the prod diagnostics endpoint`
- TO: `### Requirement: Manual parity test MUST compare the Python scorer against the local matcher`

## MODIFIED Requirements

### Requirement: Manual parity test MUST compare the Python scorer against the local matcher

The system SHALL provide a parity-mode test in
`analyser/eval/test_scorer.py` that:

1. Reads canned `(sample_id, preview_id)` pairs from the
   `EVAL_PARITY_PAIRS` environment variable.
2. Pulls both sides' fingerprints from the local fingerprint database
   (`LOCAL_FINGERPRINT_DATABASE_URL`).
3. Computes `stage2_score` locally on the eval scorer.
4. Scores the same pair with `analyser/sample_matching.py`'s Stage 2 on the
   local database.
5. Asserts the two scores are equal (integer equality).

This test MUST NOT run in CI. It MUST be invoked manually by the
operator before relying on the eval's results, and MUST also be
re-run whenever the eval scorer or `sample_matching.py` is changed.

#### Scenario: Parity holds for canned pairs

- **WHEN** `EVAL_PARITY_PAIRS="10:20,11:21"` is set, the local fingerprint
  database is reachable, and the parity test is invoked
- **THEN** the eval `stage2_score` for each pair equals the local matcher's
  Stage 2 score

#### Scenario: Parity test is skipped when EVAL_PARITY_PAIRS is unset

- **WHEN** `EVAL_PARITY_PAIRS` is not set and the parity test is
  invoked
- **THEN** the test is skipped (not failed), with a message
  explaining how to set the env var
