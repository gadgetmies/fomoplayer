## Why

The pages where a user allows the Fomo Player command-line tool (CLI) or the
browser extension to use their account ("Grant CLI access?", "Grant extension
access?") do not say which account is signed in. Someone with several Google
accounts cannot tell which Fomo Player account they are about to hand out.

Showing the address on the page would need Google's `email` scope, and Google's
sign-in screen would then tell every user that Fomo Player gets their email
address. The owner does not want that, so the account is chosen on Google's own
page instead, which shows it.

## What Changes

- Before every CLI or extension approval, a signed-in user is sent through
  Google's account chooser (`prompt=select_account`). The approval page appears
  only after an account was chosen for that same request (matched by its PKCE
  code challenge).
- The "Log in with Google" step of both flows also asks for the chooser.
- Google sign-in still asks only for `openid`; no new scope, nothing new stored.
- Backends that do not sign in with Google themselves (no Google client
  configured: CI, PR previews, the development password login) cannot show the
  chooser and keep going straight to the approval page.

## Capabilities

### New Capabilities
- `auth-consent-account`: choosing the Google account before a CLI or extension
  approval.

### Modified Capabilities

(none)

## Impact

- `packages/back/routes/auth.js`: chooser redirect, `prompt=select_account`,
  `cliAccountChosenFor` / `extensionAccountChosenFor` session keys.
- Tests: `test/tests/users/auth/cli-login-view.js`, `extension-login-view.js`.
- No demo recording: the only visible change is Google's own chooser page,
  which the CI and preview backends cannot reach (they have no Google client).
- Users with one Google account see the chooser too: one extra click per
  approval.
