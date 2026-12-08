// Loosely typed error-like value: any thrown value may reach these helpers.
type ErrorLike = { code?: unknown; severity?: unknown; schema?: unknown; table?: unknown; column?: unknown; constraint?: unknown; routine?: unknown; stack?: unknown }

export const isPostgresError = (error: unknown) => {
  return (
    error &&
    typeof error === 'object' &&
    typeof (error as ErrorLike).code === 'string' &&
    /^[0-9A-Z]{5}$/.test((error as { code: string }).code)
  )
}

export const sanitizeDbErrorContext = (error: unknown) => {
  if (!error || typeof error !== 'object') {
    return {}
  }

  const e = error as ErrorLike
  return {
    code: e.code,
    severity: e.severity,
    schema: e.schema,
    table: e.table,
    column: e.column,
    constraint: e.constraint,
    routine: e.routine,
  }
}

export const logRequestError = (
  logger: { error: (message: string, meta?: object) => unknown },
  err: any, // any thrown value: string, Error or database error
  requestContext?: object,
) => {
  if (isPostgresError(err)) {
    logger.error('Database query failed', {
      ...requestContext,
      dbError: sanitizeDbErrorContext(err),
    })
    return
  }

  logger.error(typeof err === 'string' ? err : err?.toString?.() || 'Unknown error', {
    ...requestContext,
    stack: err?.stack,
  })
}
