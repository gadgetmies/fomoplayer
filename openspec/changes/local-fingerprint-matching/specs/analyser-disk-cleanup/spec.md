## MODIFIED Requirements

### Requirement: download_and_manage_file MUST return only the file path

`download_and_manage_file(url, file_id, file_type, filename=None, downloads_dir=None)` in `analyser/extraction.py` MUST return a single `str` (the absolute or downloads-dir-relative path of the final file on disk). It MUST NOT return a tuple, and it MUST NOT contain a `needs_reprocess` flag in its return value. The function relies on the start-of-invocation invariant established by `cleanup_downloads` — that the target path is not present when the download begins — and therefore MUST NOT contain hash-comparison logic against pre-existing files, nor rename-with-counter logic for content-divergent files of the same `(file_type, file_id)`.

Call sites in `analyser/panako_processor.py` MUST update to receive a
single value (e.g. `downloaded_path = download_and_manage_file(...)`)
and any `if needs_reprocess:` branches MUST be removed.

#### Scenario: Function returns a path string, not a tuple

- **WHEN** `download_and_manage_file(url, 42, "preview")` is called
  successfully
- **THEN** the return value is a `str` and `os.path.isfile(result)`
  is `True`

#### Scenario: Failed download removes the temp file and raises

- **WHEN** the underlying `urllib.request.urlretrieve` produces an
  empty file (0 bytes), or the temp file is missing after the call
- **THEN** `download_and_manage_file` removes the temp file if
  present and raises `RuntimeError` describing the empty/missing
  download

#### Scenario: Caller in panako_processor.py uses the simplified return value

- **WHEN** the audio-samples or previews branch of
  `panako_processor.py` calls `download_and_manage_file`
- **THEN** the call site uses
  `downloaded_path = download_and_manage_file(...)` (no tuple
  unpack) and the code path does not reference a `needs_reprocess`
  variable

## REMOVED Requirements

### Requirement: Fingerprint+report runner MUST remove downloads and stale Panako worker dirs on exit

**Reason**: `analyser/run_fingerprint_and_report.py` is deleted: it wrote fingerprints and matches into the backend database's fingerprint tables, which are dropped.
**Migration**: Use `analyser/sample_matching.py --sample ID` or `--all` to match against the local fingerprint database; the production workers keep their own cleanup requirement.
