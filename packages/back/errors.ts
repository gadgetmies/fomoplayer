class AccessDeniedError extends Error {
  status: number

  constructor(...params: ConstructorParameters<typeof Error>) {
    // Pass remaining arguments (including vendor specific ones) to parent constructor
    super(...params)

    // Maintains proper stack trace for where our error was thrown (only available on V8)
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, AccessDeniedError)
    }

    this.status = 403
  }
}

export { AccessDeniedError }
