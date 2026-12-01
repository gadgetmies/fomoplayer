## 1. Back end

- [x] 1.1 `prompt=select_account` on `/login/cli/google` and `/login/extension/google`
- [x] 1.2 Record the chosen request (`cliAccountChosenFor`, `extensionAccountChosenFor`) after the Google callback
- [x] 1.3 Redirect a signed-in user to the chooser when the request has no chosen account and Google is configured

## 2. Tests

- [x] 2.1 Route tests: redirect to chooser, approval after choice, chooser again for the next link, direct approval without Google (CLI and extension)
