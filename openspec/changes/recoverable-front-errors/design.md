## Context

`App.js` wraps the whole app in one `react-error-boundary` `ErrorBoundary` whose fallback (`ErrorFallback.js`) replaces
the page with "Something went wrong" and a Reload button. A render error anywhere, even inside a popup, therefore takes
the whole page down, and the only way back is a reload that loses all state held in `App` and its children.

The trigger found by the owner: `SearchBarBase` calls `onChange` with the input's change event. `CartDropDownButton`
passes its `onCartFilterChange` prop straight through. `Tracks.js` and `NotificationsPage.js` store the argument as
`cartFilter` (an event object), and `CartDropDownButton` then calls `cartFilter.toLowerCase()` during render, which
throws. `Preview.js` declares `onCartFilterChange(_, inputValue)`, so it stores `undefined` and the player's cart popup
never filters.

App state that must survive an error lives in `App` (current track, lists, search terms, carts, cart review, notice) and
in the large class components under it (`Player`, `Tracks`, `Preview`). Errors in event handlers and promises do not
reach React error boundaries at all; today they only reach Sentry and the console.

There is no code splitting (no `React.lazy` or dynamic `import()`), so a failed chunk load is not a case to handle.

## Goals / Non-Goals

**Goals:**
- One place where every front-end error is shown to the user: a band directly below the top bar.
- A render error costs at most the failed part of the page's own local state, never the app's state.
- Reload only when the page cannot continue otherwise, and then offered, not forced.
- A written rule for agents so new code follows the same handling.

**Non-Goals:**
- Changing how errors are reported to Sentry or the backend log.
- Rewriting every existing `try`/`catch` that already shows its own message (for example the cart review's "Saving the
  decision failed" notice under the cart bar). Those stay; the new notice is for errors nothing else handled.
- The admin views' `alert()` calls for failed admin actions: they keep the state already and are admin-only. Listed as a
  follow-up, not changed here.
- The browser extension popup.

## Decisions

### 1. Region error boundaries that restore by remounting

A new `RecoverableBoundary` (built on the `react-error-boundary` package already in use) wraps each part of the page:
the top bar, the track list (`Tracks`), the player panel (`Preview`), the settings, the notifications page, each admin
view and each app-level popup. On an error it reports it (the existing `reportRenderError`), raises the error notice
naming the part ("The track list hit an error and was restored"), and remounts its children with a new `key`.

Remounting resets only that part's own component state; `App` and the parts beside it keep theirs, so the playing
track, the list, the search and the review continue. Alternatives considered:
- *Render nothing for the failed part until the user acts*: safer against loops but leaves a hole in the page for a
  one-off error; remounting heals the common case (a bad transient value such as the popup's filter text).
- *Finer boundaries around every popup and row*: more code at every call site; a crash caused by a parent's state would
  re-crash on retry anyway. The per-part boundary is the unit the user recognises.

Where the bad value lives in a parent that is not remounted (a filter string held in `App`), a remount would throw
again. Decision 2 stops that loop.

### 2. A repeat failure stops retrying and offers Reload

If the same part fails again within 10 seconds of being restored, the boundary stops remounting it and shows an inline
placeholder in its place ("This part of the page could not be shown", with a Try again button that remounts it once
more). The notice then offers Reload page, because the page can no longer continue normally. The decision (retry or
give up, given the time of the last restore) is a pure function so it is unit-tested.

### 3. The error notice below the top bar

`App` holds `errorNotice: { id, message, count, offerReload }`. An `ErrorNotice` component renders it directly below
`TopBar`, full width, using the existing notice band layout (`.undo-notice`: message, optional button, close ×) with an
error colour. The band does not move the page content's state; it pushes the content down while shown.

- It stays until closed or 15 seconds pass, longer than the 8-second undo notice, since an error needs to be read.
- The same message raised again while shown increases a count ("(2)") instead of stacking bands.
- Its Reload page button (only when `offerReload`) calls `window.location.reload()`.

Alternatives: reusing the cart bar's `UndoNotice` slot (only exists in the cart view); a toast in a corner (the owner
asked for below the top bar).

### 4. Errors outside rendering

`App` registers `window` listeners for `error` and `unhandledrejection` on mount (removed on unmount). Each shows the
notice ("Something went wrong: <message>. The page kept its state.") without retrying or reloading. Known noise is
ignored: `ResizeObserver loop` messages, `AbortError` rejections, and the cross-origin `Script error.` with no detail.
The filter is a pure function, unit-tested. Sentry's own global handlers keep reporting these as before.

### 5. When the page reloads

Reload happens only when continuing is impossible or would leave a wrong state:
- offered by the notice after a repeat failure (decision 2) or from the last-resort whole-app fallback;
- automatic, as today, when a new service worker version takes over and after an admin database reset (the old state no
  longer matches the server).
No other code calls `window.location.reload()`; the guidance says so.

### 6. The whole-app boundary stays as the last resort

`App`'s top-level `ErrorBoundary` and `ErrorFallback` remain for errors in `App`'s own render, outside every region.
`ErrorFallback`'s text is unchanged apart from saying the page state could not be kept.

### 7. Cart popup search fix

`CartDropDownButton` calls `onCartFilterChange(event.target.value)`, so every caller receives the text. `Preview.js`
changes its handler to `onCartFilterChange(value)`. The name match moves into one shared `cartNameMatches(name, filter)`
that tolerates a non-string filter (treats it as no filter), used by both cart popups, so a wrong type can no longer
crash rendering.

### 8. Guidance

A section in `AGENTS.md` (mirrored in `CLAUDE.md`, as the two files already duplicate each other) states the rule in
short, pointing at `docs/front-end-errors.md`, which explains: wrap new page parts in `RecoverableBoundary`; report
caught failures with the error notice instead of `alert()` or a console log only; never reload to recover unless the
state can no longer be trusted, and then offer it.

## Risks / Trade-offs

- [A remount restarts a part's own effects, e.g. remounting the player stops the audio] → The player is its own region,
  so a track-list error does not touch playback; a player error restarts only the player, and the playing track is kept
  in `App`.
- [Global listeners show third-party noise as errors] → Ignore list (decision 4), and same-message deduplication.
- [A bad value in `App` state makes every remount fail] → Repeat-failure detection (decision 2) stops the loop after
  one retry and offers Reload.
- [The test hook that forces a crash ships in production code] → It follows the existing `?crashTest=1` hook, extends
  it to name a part (`?crashTest=tracks`), throws once per page load, and does nothing without the query parameter.

## Migration Plan

Front-end only; no data or API changes. Rollback is reverting the merge.

## Open Questions

- None blocking. The admin views' `alert()` calls are a follow-up for the owner to decide on.
