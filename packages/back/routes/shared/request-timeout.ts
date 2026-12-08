import timeout = require('connect-timeout')
import type { Request, Response, NextFunction } from 'express'

// Requests are answered with a 503 after 25 s. (Fingerprint uploads, which once
// needed longer, no longer reach the backend: the analyser keeps fingerprints
// in its local database.)
//
// The cart similarity search ("Find similar" on a cart) is the exception. When
// the database cache is cold it reads a large part of the 1 GB nearest-
// neighbour index from disk and takes 20-30 s even for a small cart (measured
// 2026-12-07); warm, it takes about 6 s. Opening a cart warms the cache (see
// warmCartSearch), but a search started before that finishes still needs the
// longer limit.
const DEFAULT_TIMEOUT = '25s'
const CART_SEARCH_TIMEOUT = '60s'
const CART_SEARCH_TERM = /cart:~[0-9a-f-]{36}/i

type Middleware = (req: Request, res: Response, next: NextFunction) => void

const isCartSearch = (req: Request) =>
  req.method === 'GET' && /^\/api\/tracks\/?$/.test(req.path) && CART_SEARCH_TERM.test(String(req.query?.q ?? ''))

export const createRequestTimeout = ({
  defaultTimeout = DEFAULT_TIMEOUT,
  cartSearchTimeout = CART_SEARCH_TIMEOUT,
}: { defaultTimeout?: string; cartSearchTimeout?: string } = {}): Middleware => {
  const defaultLimit = timeout(defaultTimeout)
  const cartSearchLimit = timeout(cartSearchTimeout)
  return (req, res, next) => (isCartSearch(req) ? cartSearchLimit : defaultLimit)(req, res, next)
}
