import { createBrowserHistory } from 'history'
import { applyEntityNamesFromUrlParam, parseSearchTerms } from './searchTerms'
import type { SearchTerm } from './searchTerms'

// The app's browser history, shared by the router and the code that writes search addresses. Entries written with
// window.history directly carry no router state, and the router ignores Back and Forward to such entries (it takes
// them for the browser's page-load popstate), so the page would not follow the address.
export const browserHistory = createBrowserHistory()

const isSearchPath = (pathname: string): boolean => /^\/search\/?$/.test(pathname)

// The results a search address asks for, as a string: two addresses with the same key show the same results. The
// entity names, the page offset and the order of the parameters do not change the results, so they are left out.
export const searchKeyOf = (search: string): string => {
  const params = new URLSearchParams(search)
  const onlyNew = params.get('onlyNew')
  return JSON.stringify([
    params.get('q') || '',
    params.get('sort') || '-released',
    String(params.get('limit') || 100),
    params.get('addedSince') || '',
    onlyNew === 'true' ? 'true' : '',
    params.get('newArtistsOnly') === 'true' ? 'true' : '',
  ])
}

export type SearchFilters = {
  sort: string
  limit: string | number
  addedSince: string
  onlyNew: string
  newArtistsOnly?: string
}

export interface SearchFromLocation {
  searchTerms: SearchTerm[]
  filters: SearchFilters
  key: string
}

// The search a browser address shows ({ searchTerms, filters, key }), or null when the address shows no search.
export const searchFromLocation = ({
  pathname,
  search,
}: {
  pathname: string
  search: string
}): SearchFromLocation | null => {
  if (!isSearchPath(pathname)) return null
  const params = new URLSearchParams(search)
  const query = params.get('q') || ''
  if (!query) return null
  return {
    searchTerms: applyEntityNamesFromUrlParam(parseSearchTerms(query), params.get('names') || ''),
    filters: {
      sort: params.get('sort') || '-released',
      limit: params.get('limit') || 100,
      addedSince: params.get('addedSince') || '',
      onlyNew: params.get('onlyNew') || '',
      newArtistsOnly: params.get('newArtistsOnly') || '',
    },
    key: searchKeyOf(search),
  }
}

export type SearchAddressMode = 'push' | 'replace' | 'none'

// Puts a search address in the browser history. 'push' adds an entry, unless the current address already shows the
// same results (pressing Enter again, an entity name filled in), when it replaces it, so Back never lands on the same
// search. 'replace' replaces the current entry and 'none' leaves the history alone (the address is already there:
// Back, Forward).
export const writeSearchAddress = (url: string, mode: SearchAddressMode = 'push'): void => {
  if (mode === 'none') return
  const { pathname, search } = window.location
  const [, urlSearch = ''] = url.split('?')
  const sameSearch = isSearchPath(pathname) && searchKeyOf(search) === searchKeyOf(urlSearch)
  if (mode === 'push' && !sameSearch) {
    browserHistory.push(url)
  } else {
    browserHistory.replace(url)
  }
}

// The searches shown in this page load, by search key, as they were when the user left them (terms, results, page,
// the cart search's settings): Back and Forward show them again at once instead of searching again. The oldest are
// dropped past `size`.
export class SearchViewCache<V extends { searchResults?: unknown } = { searchResults?: unknown }> {
  size: number
  views: Map<string, V>

  constructor(size = 20) {
    this.size = size
    this.views = new Map()
  }

  get(key: string): V | undefined {
    return this.views.get(key)
  }

  set(key: string, view: V): void {
    this.views.delete(key)
    this.views.set(key, view)
    while (this.views.size > this.size) this.views.delete(this.views.keys().next().value as string)
  }

  // Applies a change to the rows of every kept search (a track added to or removed from a cart), so a search shown
  // again does not show the rows as they were.
  patchResults(patch: (searchResults: V['searchResults']) => V['searchResults']): void {
    for (const [key, view] of this.views) {
      const searchResults = patch(view.searchResults)
      if (searchResults !== view.searchResults) this.views.set(key, { ...view, searchResults })
    }
  }

  clear(): void {
    this.views.clear()
  }
}
