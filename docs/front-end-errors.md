# Front-end errors keep the page's state

When something fails on the front-end, the user keeps their place: the playing track, the list and its scroll position,
the search, the open cart and a cart review in progress. The page tells them what failed and carries on. It reloads only
when it cannot continue otherwise.

## What the user sees

- **A notice below the top bar** (`ErrorNotice.js`) says what failed. It has a close button and goes away after
  15 seconds. When the same message comes again while the notice is shown, a count appears instead of a second notice.
- **A part of the page that fails to render is drawn again** from the app's current state. The parts are the top bar,
  the track list, the player, the settings, the notifications page, each admin view and the app-level popups. Only that
  part's own component state is lost (an open drop-down, a half-typed field). The notice says "The track list hit an
  error and was restored."
- **A part that fails again within 10 seconds is not drawn again.** Instead it shows "… could not be shown" with a
  Try again button, and the notice offers **Reload page**.
- **Errors outside rendering** (click handlers, timers, promises nobody caught) only show the notice. Browser noise is
  ignored: aborted requests, ResizeObserver loop messages, and cross-origin "Script error." without detail.
- **The whole-page "Something went wrong" screen** (`ErrorFallback.js`) is the last resort, for errors in `App`'s own
  render outside every restorable part.

## Rules for new front-end code

1. **Put new page parts inside a `RecoverableBoundary`.** Use `<RecoverableBoundary part="<test name>" label="The
   <part>">`. The boundaries live in `App.tsx` and `Player.tsx`. A new page or popup rendered beside the existing parts
   gets its own boundary; a component inside an existing part is already covered.
2. **Report a failure you catch with the error notice.** Use `useErrorNotice()` from `ErrorNoticeContext.ts` (or
   `static contextType = ErrorNoticeContext` in a class) and call `showErrorNotice({ message })` with a sentence the
   user understands ("Saving the cart failed."). Do not use `alert()`, and do not only log to the console. A failure
   that belongs to a specific control (the cart review's notice under the cart bar, a form field's message) can keep
   its local message.
3. **Never reload to recover.** Call `window.location.reload()` only when the state can no longer be trusted or the page
   cannot go on:
   - a new service worker version takes over (`registerServiceWorker.ts`);
   - the admin database reset (`AdminDatabaseReset.js`).

   Anywhere else, offer the reload instead with `showErrorNotice({ message, offerReload: true })`.
4. **Don't let a bad value crash rendering.** Code that renders user input or server data should accept a missing or
   wrongly typed value. For example, `cartNameMatches` treats a non-string search as no search. A crash that a guard
   would have prevented costs the part its state.

## Testing

- The decisions (restore or give up, noise, counting a repeated message) are in `frontErrors.js`. They are unit-tested
  in `frontErrors.test.js`.
- `?crashTest=<part>` makes a part fail until it has been restored once. `?crashTest=<part>:2` makes it fail twice, so
  it ends up on the "could not be shown" message. `?crashTest=1` still crashes the whole page.
- The browser test `packages/back/test/browser/front-errors.js` and the demo tests `front-errors-local.js` /
  `front-errors-preview.js` use these hooks.
