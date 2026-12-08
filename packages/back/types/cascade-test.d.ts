// cascade-test types `test` handlers as `(context?: TestContext) => ...`, which makes every handler that destructures
// the context (`async ({ page }) => ...`) a type error under `strict`. The runner always passes the context that
// `setup` returned, so these declarations make the context a required `any` parameter. Everything else mirrors
// cascade-test's own `TestSuite`.
declare module 'cascade-test' {
  type TestHandler = (context: any) => any
  interface TestSuite {
    setup?: (parentContext?: any) => any
    teardown?: (context?: any) => any
    timeout?: number
    [testName: string]: TestHandler | TestSuite | number | undefined
  }
  export function test(suite: TestSuite, config?: unknown): Promise<void>
}
