# Optional: a before video of the old UI

Part of the `demo-tests` skill (`SKILL.md` in this folder). Read this when a PR
should also show the flow on the UI as it was before the change.

A before video is optional — add it when the old UI had a way to do the same
thing and seeing both helps the reviewer. A demo test never has to define one.
Ask for it with a third block in the PR body, naming the test to record before
the change:

````
```demo-test-before
test/browser/<feature>-local.js
```
````

The local demo workflow then records, in parallel:

- **after** — the ` ```demo-test ` file on the merge commit GitHub checks out
  for the PR (master + the PR);
- **before** — the ` ```demo-test-before ` file from that merge commit, with
  every other file switched to the merge commit's first parent (the `master`
  commit the PR merges onto), and `DEMO_PHASE=before`. The two videos differ
  only by the PR's changes.

Without the block no before job runs.

## Writing the before cases

The simplest before test is the `-local.js` file itself, written with
`demoTest` from `test/lib/demo-test.ts` instead of `test`:

```js
const { demoTest } = require('../lib/demo-test')
const { gotoFeature, cases, casesBeforeChange } = require('../lib/<feature>-steps')

demoTest({
  teardown: teardownSharedContext,
  setup: async () => { /* shared seeding + navigation */ },
  cases,              // the ordinary test cases: the flow on the new UI
  casesBeforeChange,  // optional: the same flow on the old UI
})
```

Both are plain cascade-test case objects (`{ 'case name': async ({ page }) =>
{ ... } }`), not setup hooks. `casesBeforeChange` replaces `cases` in exactly
one run, the before recording; every other run — `ci:test:browser:demo`, local
runs, the demo-test and demo-preview recordings — runs `cases`. Keep both sets
next to each other in the shared steps file. The `-preview.js` file passes only
`cases`: the preview workflow has no before recording, because there is no
deployed before app.

The before run uses the PR's `test/` directory with the **old** app,
dependencies and migrations, so `setup` and `casesBeforeChange` may only use
what existed before the PR: no new table, endpoint, package or selector. If the
PR changes something `setup` relies on, branch on `isBeforeChange` (exported
from `demo-test.ts`). If the block names a `demoTest` file without
`casesBeforeChange`, the before job fails with a message saying so. The block
may also name a separate plain test file.

The admin tab bar pair (`admin-tab-bar-local.js` / `-preview.js`, steps in
`test/lib/admin-tab-bar-steps.ts`) is the example.

## Recording the before video locally

In a checkout of `master` with this branch's `packages/back/test` copied in
(and the front-end rebuilt there), run the local recording command from
`SKILL.md` with `DEMO_PHASE=before` added.
