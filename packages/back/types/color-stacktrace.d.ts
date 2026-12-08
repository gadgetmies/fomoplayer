// color-stacktrace ships no type declarations (and has no @types package).
declare module 'color-stacktrace' {
  export function init(ErrorClass: ErrorConstructor, options?: Record<string, unknown>): void
}
