// cascade-test types its handlers as `(context?: TestContext) => ...`, where
// TestContext is a bag of `any`. That forces every handler to cope with an
// `undefined` context and rejects handlers that declare their own context type.
// The runner always passes the context that `setup` returned (merged with the
// parents' contexts), so this declaration types the context parameter as `any`:
// a handler may leave it untyped or annotate it with the shape its `setup`
// returns. Everything else is re-exported from the package's own types.
declare module 'cascade-test' {
  import type {
    TestConfig,
    TestReporter,
    CIEnvironment,
    TestReporterType,
    TestInfo,
    TestResult,
    TestSummary,
    TimeoutConfig,
    TestOptions,
    TestContext,
  } from 'cascade-test/dist/types.js'
  import fileUtils from 'cascade-test/dist/lib/file-utils.js'
  import { createReporter, detectCI, addCIAnnotations } from 'cascade-test/dist/lib/reporters.js'

  export type {
    TestContext,
    TestOptions,
    TimeoutConfig,
    TestConfig,
    TestReporter,
    TestInfo,
    TestResult,
    TestSummary,
    CIEnvironment,
    TestReporterType,
  }
  export type TestRunResult = string | void
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the context is whatever the suite's setup returned
  type SuiteContext = any
  export type TestFunction = (context: SuiteContext) => TestRunResult | Promise<TestRunResult>
  export type SetupFunction = (parentContext: SuiteContext) => Promise<SuiteContext> | SuiteContext
  export type TeardownFunction = (context: SuiteContext) => Promise<void> | void
  export type SkipFunction = () => { reason: string; until: Date | string } | null | undefined
  export interface TestSuite {
    setup?: SetupFunction
    teardown?: TeardownFunction
    skip?: SkipFunction
    timeout?: number
    [testName: string]: TestFunction | TestSuite | SetupFunction | TeardownFunction | SkipFunction | number | undefined
  }
  export type TestFunctionType = (suite: TestSuite, config?: TestConfig) => Promise<void>
  export const test: TestFunctionType
  export { fileUtils, createReporter, detectCI, addCIAnnotations }
}
