## MODIFIED Requirements

### Requirement: `--score-after` MUST fire on cumulative completion regardless of order

The parent process MUST tally previews stored in the local fingerprint database as worker results return, and MUST run a local matching pass over new previews (`sample_matching.match_new_previews`, uploading changed results) once each time the cumulative count crosses a multiple of `--score-after`, and once more at the end of the run when previews were stored since the last pass. Because a pass covers every unmatched preview and merges idempotently, out-of-order worker completion MUST NOT affect its result. Worker processes MAY continue fingerprinting while a pass is in flight. The server-side scoring endpoint is no longer called.

#### Scenario: Matching fires once per threshold crossing

- **WHEN** `--score-after 1000` is set and 2300 previews are stored across out-of-order worker completions
- **THEN** the parent runs a matching pass at the 1000 and 2000 cumulative crossings and once at the end

#### Scenario: Below-threshold run matches at the end

- **WHEN** `--batch-size 10 --score-after 1000` is set
- **THEN** no pass runs mid-run and one pass runs when the run ends
