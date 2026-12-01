# auth-consent-account Specification

## Purpose
TBD - created by archiving change consent-google-account. Update Purpose after archive.
## Requirements
### Requirement: Approvals go through Google's account chooser
The CLI and browser-extension approval pages SHALL, on a backend that signs in
with Google, be shown only after the user chose a Google account in Google's
account chooser for that same authorization request. Fomo Player SHALL NOT ask
Google for any scope beyond `openid` for this.

#### Scenario: Signed-in user opens a CLI link
- **WHEN** a user who is already signed in opens a new CLI authorization link
- **THEN** they are redirected to `/login/cli/google`, which starts Google
  sign-in with `prompt=select_account` and the CLI request in its state

#### Scenario: Account chosen
- **WHEN** the Google callback completes for that CLI or extension request
- **THEN** the approval page for that request is shown with Allow and Deny

#### Scenario: Next request
- **WHEN** the same session opens another authorization link
- **THEN** the account chooser is shown again before its approval page

#### Scenario: Signed-in user opens an extension link
- **WHEN** a signed-in user opens a new extension authorization link
- **THEN** they are redirected to `/login/extension/google`, which starts
  Google sign-in with `prompt=select_account`

### Requirement: Backends without Google sign-in keep the direct approval
A backend without a Google client configured SHALL show the approval page to a
signed-in user directly, since it cannot show Google's chooser.

#### Scenario: CI or preview backend
- **WHEN** a session signed in with the password login or the GitHub Actions
  login opens a CLI or extension authorization link
- **THEN** the approval page is shown without a Google redirect

