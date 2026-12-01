# front-end-error-recovery Specification

## Purpose
How the front-end handles errors without losing the user's place: errors are shown in a notice below the top bar, the failed part of the page is drawn again while the rest of the state is kept, and the page is reloaded only when the user chooses to.
## Requirements
### Requirement: Errors are shown in a notice below the top bar
The front-end SHALL show every error it catches and does not handle locally in a notice band placed directly below the
top bar, across the full width of the page. The notice SHALL say what failed in plain words, SHALL have a close button,
and SHALL go away by itself after 15 seconds. When the same message is raised again while the notice is shown, the
notice SHALL show a count of how many times it occurred instead of adding another band.

#### Scenario: A failing part of the page shows the notice
- **WHEN** the track list fails to render
- **THEN** a notice below the top bar says the track list hit an error and was restored

#### Scenario: Repeated errors are counted
- **WHEN** the same error is raised twice while its notice is shown
- **THEN** one notice is shown, with the count 2

#### Scenario: The notice can be closed
- **WHEN** the user presses the notice's close button
- **THEN** the notice is removed and the page is otherwise unchanged

### Requirement: A failed part of the page is restored without losing the app's state
The front-end SHALL divide the page into restorable parts: the top bar, the track list, the player panel, the settings,
the notifications page, each admin view and each app-level popup. When one part fails to render, the front-end SHALL
report the error as today (Sentry and the backend error log), show the notice, and render that part again from the
app's current state. The other parts and the app's state (the playing track, the lists, the search, the carts, the
cart review) SHALL be kept, and the page SHALL NOT reload.

#### Scenario: A track list error keeps the playing track
- **WHEN** a track is playing and the track list fails to render
- **THEN** the track list is shown again, the same track is still playing, and the page was not reloaded

#### Scenario: The error is still reported
- **WHEN** a part of the page fails to render
- **THEN** the error is sent to Sentry and to the backend error log

### Requirement: A part that keeps failing offers a reload instead of looping
When a part fails again within 10 seconds of being restored, the front-end SHALL stop restoring it, SHALL show in its
place a message that it could not be shown with a Try again button, and the notice SHALL offer a Reload page button.
The page SHALL NOT reload unless the user presses it.

#### Scenario: Second failure in a row
- **WHEN** the player panel fails, is restored, and fails again within 10 seconds
- **THEN** the player panel area says it could not be shown and offers Try again, and the notice offers Reload page

#### Scenario: Try again
- **WHEN** the user presses Try again on a part that could not be shown
- **THEN** the front-end renders that part once more

### Requirement: Errors outside rendering show the notice and change nothing else
Errors thrown in event handlers or timers and promise rejections nobody handled SHALL show the notice without
restoring, reloading or changing any part of the page. Browser noise that is not an app failure (ResizeObserver loop
messages, aborted requests, cross-origin "Script error." without detail) SHALL NOT show the notice.

#### Scenario: A failed request nobody handled
- **WHEN** a request started by a button rejects and no code catches it
- **THEN** the notice shows the failure and the page state is unchanged

#### Scenario: An aborted request
- **WHEN** a request is aborted because the user moved on
- **THEN** no notice is shown

### Requirement: The page reloads only when it cannot continue otherwise
The front-end SHALL reload the page by itself only when a new service worker version takes over or after an admin
database reset. In every other case a reload SHALL only be offered to the user: by the notice after a repeat failure,
or by the whole-app error screen, which SHALL be shown only for errors outside every restorable part.

#### Scenario: A one-off popup error
- **WHEN** a popup fails to render once
- **THEN** the page is not reloaded and no Reload button is offered

