// Whether a cart's name matches the text typed in a cart popup's search: case-insensitive, and anything that is not a
// non-empty string (an empty search, or a value of the wrong type) matches every cart, so the popup never fails to
// render over its search.
export const cartNameMatches = (name: string | null | undefined, filter: unknown): boolean =>
  typeof filter !== 'string' ||
  filter === '' ||
  String(name ?? '')
    .toLocaleLowerCase()
    .includes(filter.toLocaleLowerCase())
