// Demo tests with an optional recording of the UI as it was before the change.
//
//   demoTest({ setup, teardown, cases, casesBeforeChange })
//
// `cases` are the demo's ordinary test cases ({ 'case name': async ({ page }) => { ... } }): the flow on the
// changed UI. `casesBeforeChange` is an optional second set of cases walking the same flow on the UI as it was
// before the change. They are not setup hooks; they replace `cases` in exactly one run: the before recording that a
// PR asks for with a demo-test-before block, which runs this file with DEMO_PHASE=before against the app code of
// the commit the PR merges onto. Every other run (normal CI, local runs, the demo-test and demo-preview
// recordings) runs `cases`. Both sets share `setup` and `teardown`.
import { test } from 'cascade-test'
import type { TestSuite } from 'cascade-test'

const isBeforeChange = process.env.DEMO_PHASE === 'before'

// A case is called with the page (and whatever the suite's `setup` returns) as its argument.
type Cases = Record<string, (context: any) => unknown> // any: each suite's setup decides the context it passes

interface DemoTestSuite {
  setup?: (...args: any[]) => unknown // any: cascade-test passes suite-specific arguments
  teardown?: (...args: any[]) => unknown
  cases: Cases
  casesBeforeChange?: Cases
}

const demoTest = ({ cases, casesBeforeChange, ...suite }: DemoTestSuite) => {
  const selected = isBeforeChange ? casesBeforeChange : cases
  if (!selected || Object.keys(selected).length === 0) {
    throw new Error(
      isBeforeChange
        ? 'DEMO_PHASE=before, but this demo test defines no `casesBeforeChange`. Add them, or remove the demo-test-before block from the PR body.'
        : 'demoTest needs at least one case in `cases`',
    )
  }
  return test({ ...suite, ...selected } as TestSuite)
}

export { demoTest, isBeforeChange }
