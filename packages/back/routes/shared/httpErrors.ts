export class HttpError extends Error {
  constructor(message?: string) {
    super()
    this.message = message as string // unset when a caller gives none, as in the JavaScript original
  }

  getCode(): number {
    if (this instanceof BadRequest) {
      return 400
    } else if (this instanceof Unauthorized) {
      return 401
    } else if (this instanceof Forbidden) {
      return 403
    } else if (this instanceof NotFound) {
      return 404
    }
    return 500
  }
}

export class BadRequest extends HttpError {}
export class Unauthorized extends HttpError {}
export class Forbidden extends HttpError {}
export class NotFound extends HttpError {}

// Maps an error thrown by a route to the response sent to the client. Store
// clients flag rate limits and block pages with isRateLimit; those are a
// temporary outage of the store, not a server error.
export const errorResponse = (err: any): { code: number; message: string } => {
  if (err instanceof HttpError) return { code: err.getCode(), message: err.message }
  if (err.isRateLimit) {
    return { code: 503, message: 'The store is temporarily unavailable. Try again in a few minutes.' }
  }
  return { code: 500, message: 'Internal server error' }
}
