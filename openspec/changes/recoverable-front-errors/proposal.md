## Why

Typing in the search box of a track's cart popup crashes the page: the search box hands its handler the input event, the
track list and the notifications page store that event as the filter text, and the popup then calls `toLowerCase()` on
it. Any render error like this replaces the whole app with the "Something went wrong" screen, whose only way out is
Reload, so the user loses the playing track, the list position, the search, the open cart and the review in progress.
One broken control should not cost the user their place.

## What Changes

- Fix the cart popup search: every cart popup filters its carts by the typed text, on the track rows, in the player and
  on the notifications page.
- Errors on the front-end show a notice in a band directly below the top bar, saying what failed, and leave the rest of
  the page and its state as it was.
- A part of the page that fails to render (the top bar, the track list, the player, the settings, the notifications
  page, an admin view, a popup) is restored on its own without reloading the page; the app-wide state (playing track,
  lists, search, carts, cart review) is kept.
- The page reloads only when it cannot continue otherwise: when a part of the page keeps failing after it was restored,
  the notice offers Reload rather than the app reloading by itself, and the existing automatic reloads (a new service
  worker version, an admin database reset) stay. The whole-app "Something went wrong" screen remains only as the last
  resort for errors outside every restorable part.
- Errors thrown outside rendering (in click handlers, timers and failed requests nobody caught) also show the notice,
  without changing the page.
- Agent guidance (`AGENTS.md`, which `CLAUDE.md` imports, and a section in `docs/`) states this handling so new front-end code follows
  it.

## Capabilities

### New Capabilities
- `front-end-error-recovery`: how the front-end reports an error to the user (the notice below the top bar), restores a
  failed part of the page while keeping the app's state, and when a reload is offered or done.
- `cart-popup-search`: the search box of the cart popups filters the listed carts by name.

### Modified Capabilities
<!-- none: no existing spec covers the cart popup search or front-end error handling -->

## Impact

- Front-end: `App.js` (notice state, region boundaries around the top bar, routes, player and popups),
  `ErrorFallback.js`, a new region boundary component and error notice component, `CartDropDownButton.js`,
  `Preview.js` (cart filter handler), `index.js` or `App.js` for the window `error` / `unhandledrejection` listeners.
- Error reporting to Sentry and `/log/error` is unchanged; every caught error is still reported.
- Agent guidance: `AGENTS.md`, `docs/front-end-errors.md`.
- Tests: front-end unit tests for the recovery decisions, browser tests and the paired demo tests (`demo-test` /
  `demo-preview`) for the notice, the restored region and the cart popup search.
