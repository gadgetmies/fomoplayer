import { BadRequest } from './httpErrors'

const isMissing = (value: unknown): value is undefined | null | '' => value === undefined || value === null || value === ''

/**
 * The offset and limit query parameters of a paged track list. A missing value gets its default; anything else must
 * be an integer, the offset 0 or more and the limit from 1 to maxLimit. A limit of 0 is an error: it neither skips
 * the list nor returns every track.
 */
export const parsePage = (
  { offset, limit }: { offset?: unknown; limit?: unknown } = {},
  { defaultLimit, maxLimit }: { defaultLimit: number; maxLimit: number },
): { offset: number; limit: number } => {
  const parsedOffset = isMissing(offset) ? 0 : Number(offset)
  const parsedLimit = isMissing(limit) ? defaultLimit : Number(limit)
  if (!Number.isInteger(parsedOffset) || parsedOffset < 0) {
    throw new BadRequest(`offset must be an integer of 0 or more, got: ${offset}`)
  }
  if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > maxLimit) {
    throw new BadRequest(`limit must be an integer from 1 to ${maxLimit}, got: ${limit}`)
  }
  return { offset: parsedOffset, limit: parsedLimit }
}

/**
 * The `store` query parameter (given once or repeated) as lower-case store names, or null when no store is given.
 */
export const parseStores = (stores: unknown): string[] | null => {
  const names = (Array.isArray(stores) ? stores : stores ? [stores] : [])
    .map((store) => (typeof store === 'string' ? store.toLowerCase().trim() : ''))
    .filter(Boolean)
  return names.length > 0 ? names : null
}

/**
 * An optional date query parameter (e.g. `since`): undefined when not given, otherwise it must parse as a date.
 */
export const parseDate = (name: string, value: unknown) => {
  if (isMissing(value)) return undefined
  if (Number.isNaN(new Date(value as string).getTime())) throw new BadRequest(`${name} must be a date, got: ${value}`)
  return value as string // the query value, validated above
}

const REVIEW_FILTERS = ['to-review', 'accepted', 'rejected']

/**
 * The `review` query parameter of a cart page: one of `to-review`, `accepted` or `rejected`, or undefined when not
 * given (all tracks).
 */
export const parseReview = (value: unknown): string | undefined => {
  if (isMissing(value)) return undefined
  if (typeof value !== 'string' || !REVIEW_FILTERS.includes(value)) {
    throw new BadRequest(`review must be one of ${REVIEW_FILTERS.join(', ')}, got: ${value}`)
  }
  return value
}
