## 1. Cart popup search

- [x] 1.1 Add `cartNameMatches(name, filter)` (case-insensitive, non-string filter counts as empty) with unit tests, and use it in `CartDropDownButton` and `CartSelectorDropDownButton`
- [x] 1.2 Make `CartDropDownButton` call `onCartFilterChange` with the input's text; change `Preview.js` to take the text
- [x] 1.3 Browser test: typing in the cart popup of a track row and of the player filters the carts without an error

## 2. Recovery decisions

- [x] 2.1 Pure module for the decisions: retry or give up after a failure (10-second window), whether a window error or rejection is noise, and merging a repeated notice message into a count; unit tests

## 3. Error notice

- [x] 3.1 `ErrorNotice` component below `TopBar` in `App.js`, reusing the `.undo-notice` band layout with an error colour; close button, 15-second timeout, count, optional Reload page button
- [x] 3.2 `App` state and `showErrorNotice({ message, offerReload })` / `dismissErrorNotice`

## 4. Restorable parts

- [x] 4.1 `RecoverableBoundary` component: report, raise the notice, remount once; on a repeat failure show the inline "could not be shown" placeholder with Try again and raise the notice with Reload page
- [x] 4.2 Wrap the top bar, track list, player panel, settings, notifications page, admin views and app-level popups in `App.js` / `Player.js`
- [x] 4.3 Extend the crash test hook to name a part (`?crashTest=<part>` throws once per page load in that part; `?crashTest=1` keeps its whole-app behaviour)
- [x] 4.4 Update `ErrorFallback` text for the last-resort case

## 5. Errors outside rendering

- [x] 5.1 `window` `error` and `unhandledrejection` listeners in `App` that raise the notice, skipping noise

## 6. Guidance

- [x] 6.1 `docs/front-end-errors.md` explaining the handling and the reload rule
- [x] 6.2 Short section in `AGENTS.md` (which `CLAUDE.md` imports), pointing at the doc

## 7. Tests and demos

- [x] 7.1 Browser test: a track list crash while a track plays shows the notice, restores the list and keeps the track playing without a reload
- [x] 7.2 Browser test: a repeat crash shows the placeholder, Try again and the notice's Reload page
- [x] 7.3 Paired `demo-test` / `demo-preview` tests for the cart popup search and the restored track list, sharing their steps
- [x] 7.4 Full suite: `yarn test`, `yarn test:browser`, the demo tests
