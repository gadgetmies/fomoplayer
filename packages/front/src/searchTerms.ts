import type { Track } from 'fomoplayer_shared/types'

// One term of the search box: free text, or a filter such as `artist:42`, `bpm:120-130` or `key:~8A`. `value` is the
// term as typed; the other fields hold what the filter type reads of it.
export interface SearchTerm {
  type: string
  value: string
  id?: number | string
  name?: string
  similar?: boolean
  min?: number
  max?: number
  bpm?: number
  fuzzy?: boolean
  key?: string
  compatible?: boolean
}

// The part of a track the local match reads: tracks of the lists, carts and search results all satisfy it.
export type MatchableTrack = Partial<
  Pick<Track, 'id' | 'title' | 'artists' | 'keys' | 'releases' | 'labels' | 'genres' | 'stores'>
> & { bpms?: unknown }

const splitTextByWhitespace = (text: string | null | undefined): SearchTerm[] => {
  if (!text) {
    return []
  }

  const trimmed = text.trim()
  if (!trimmed) {
    return []
  }

  const terms: SearchTerm[] = []
  let inQuotes = false
  let quoteChar: string | null = null
  let currentTerm = ''
  let i = 0

  while (i < trimmed.length) {
    const char = trimmed[i]
    const isQuote = char === '"' || char === "'"
    const isWhitespace = /\s/.test(char)

    if (isQuote && !inQuotes) {
      if (currentTerm.trim()) {
        terms.push({ type: 'text', value: currentTerm.trim() })
        currentTerm = ''
      }
      inQuotes = true
      quoteChar = char
      i++
      continue
    } else if (isQuote && inQuotes && char === quoteChar) {
      if (currentTerm) {
        terms.push({ type: 'text', value: currentTerm })
        currentTerm = ''
      }
      inQuotes = false
      quoteChar = null
      i++
      continue
    } else if (isWhitespace && !inQuotes) {
      if (currentTerm.trim()) {
        terms.push({ type: 'text', value: currentTerm.trim() })
        currentTerm = ''
      }
      i++
      continue
    } else {
      currentTerm += char
      i++
    }
  }

  if (currentTerm.trim()) {
    terms.push({ type: 'text', value: currentTerm.trim() })
  }

  return terms
}

const parseFilterTerm = (type: string, value: string, raw: string): SearchTerm => {
  switch (type) {
    case 'artist':
    case 'label':
    case 'release':
    case 'track':
    case 'genre': {
      if (type === 'track' && value.startsWith('~')) {
        const idValue = value.slice(1)
        const id = parseInt(idValue, 10)
        if (!isNaN(id) && String(id) === idValue) return { type, value: raw, id, similar: true }
        if (idValue) return { type, value: raw, name: idValue, similar: true }
      }
      const id = parseInt(value, 10)
      if (!isNaN(id) && String(id) === value) return { type, value: raw, id }
      if (value && type !== 'genre') return { type, value: raw, name: value }
      break
    }
    case 'bpm': {
      const rangeMatch = value.match(/^(\d+)-(\d+)$/)
      if (rangeMatch) return { type: 'bpm', value: raw, min: parseInt(rangeMatch[1]), max: parseInt(rangeMatch[2]) }
      const fuzzyMatch = value.match(/^~(\d+(?:\.\d+)?)$/)
      if (fuzzyMatch) return { type: 'bpm', value: raw, fuzzy: true, bpm: parseFloat(fuzzyMatch[1]) }
      const exactMatch = value.match(/^\d+(?:\.\d+)?$/)
      if (exactMatch) return { type: 'bpm', value: raw, bpm: parseFloat(value) }
      break
    }
    case 'cart': {
      // cart:~<uuid> searches for tracks similar to the user's cart (grouped cart search).
      const uuid = value.startsWith('~') ? value.slice(1) : ''
      if (/^[0-9a-f-]{36}$/i.test(uuid)) return { type: 'cart', value: raw, id: uuid.toLowerCase(), similar: true }
      break
    }
    case 'key': {
      const compatible = value.startsWith('~')
      const keyValue = compatible ? value.slice(1) : value
      if (keyValue) return { type: 'key', value: raw, key: keyValue, compatible }
      break
    }
  }
  return { type: 'text', value: raw }
}

export const parseSingleTerm = (raw: string): SearchTerm => {
  const colonIdx = raw.indexOf(':')
  if (colonIdx <= 0) return { type: 'text', value: raw }
  const type = raw.slice(0, colonIdx).toLowerCase()
  const value = raw.slice(colonIdx + 1)
  return parseFilterTerm(type, value, raw)
}

export const parseSearchTerms = (searchString: string | null | undefined): SearchTerm[] => {
  if (!searchString) {
    return []
  }

  const terms: SearchTerm[] = []
  const filterPattern = /(\S+:\S+)/g
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = filterPattern.exec(searchString)) !== null) {
    if (match.index > lastIndex) {
      const textBefore = searchString.substring(lastIndex, match.index)
      terms.push(...splitTextByWhitespace(textBefore))
    }
    terms.push(parseSingleTerm(match[0]))
    lastIndex = match.index + match[0].length
  }

  const remainingText = searchString.substring(lastIndex)
  terms.push(...splitTextByWhitespace(remainingText))
  return terms
}

const ENTITY_TYPES_FOR_SERIALIZATION = ['artist', 'label', 'release', 'track', 'genre']

const termToString = (term: SearchTerm): string => {
  if (term.type === 'text') return /\s/.test(term.value) ? `"${term.value}"` : term.value
  if (term.type === 'cart') return `cart:~${term.id}`
  if (ENTITY_TYPES_FOR_SERIALIZATION.includes(term.type)) {
    if (term.id !== undefined && term.id !== null) {
      return term.type === 'track' && term.similar ? `${term.type}:~${term.id}` : `${term.type}:${term.id}`
    }
    if (term.name) {
      const escaped = /\s/.test(term.name) ? `"${term.name}"` : term.name
      return term.type === 'track' && term.similar ? `${term.type}:~${escaped}` : `${term.type}:${escaped}`
    }
  }
  return term.value
}

export const searchTermsToString = (
  searchTerms: SearchTerm[] | null | undefined,
  preserveTrailingSpace = false,
): string => {
  if (!searchTerms || searchTerms.length === 0) {
    return ''
  }

  const result = searchTerms.map(termToString).join(' ')

  return preserveTrailingSpace ? result : result.trim()
}

export const searchTermsToQueryString = (searchTerms: SearchTerm[] | null | undefined): string => {
  return searchTermsToString(searchTerms)
}

export const hasEntityTerm = (searchTerms: SearchTerm[], entityType: string, entityId: number | string): boolean => {
  return searchTerms.some((term) => term.type === entityType && term.id === entityId)
}

export const addEntityTerm = (
  searchTerms: SearchTerm[],
  entityType: string,
  entityId: number | string,
  entityName: string | undefined = undefined,
): SearchTerm[] => {
  if (hasEntityTerm(searchTerms, entityType, entityId)) {
    return searchTerms
  }

  const entityTerm: SearchTerm = {
    type: entityType,
    value: `${entityType}:${entityId}`,
    id: entityId,
    ...(entityName ? { name: entityName } : {}),
  }

  const textTerms = searchTerms.filter((term) => term.type === 'text')
  const entityTerms = searchTerms.filter((term) => term.type !== 'text')
  return [...entityTerms, entityTerm, ...textTerms]
}

export const removeEntityTerm = (
  searchTerms: SearchTerm[],
  entityType: string,
  entityId: number | string,
): SearchTerm[] => {
  return searchTerms.filter((term) => !(term.type === entityType && term.id === entityId))
}

export const updateTextTerms = (searchTerms: SearchTerm[], textValue: string): SearchTerm[] => {
  const entityTerms = searchTerms.filter((term) => term.type !== 'text')
  const textTerms = splitTextByWhitespace(textValue)
  return [...entityTerms, ...textTerms]
}

export const getTextValueFromTerms = (
  searchTerms: SearchTerm[] | null | undefined,
  preserveTrailingSpace = false,
): string => {
  if (!searchTerms || searchTerms.length === 0) {
    return ''
  }
  const result = searchTerms.map((term) => term.value).join(' ')
  return preserveTrailingSpace ? result : result
}

/**
 * Encode entity term display names into a URL parameter string.
 * Format: "artist:42=Some Artist,label:100=Some Label"
 * Only entity terms with a known name are included.
 */
export const entityNamesToUrlParam = (searchTerms: SearchTerm[]): string => {
  const namedEntityTerms = searchTerms.filter((t) => t.type !== 'text' && t.name)
  if (namedEntityTerms.length === 0) return ''
  return namedEntityTerms.map((t) => `${t.value}=${encodeURIComponent(t.name as string)}`).join(',')
}

/**
 * Merge display names from a `names` URL parameter back into parsed search terms.
 * namesParam format: "artist:42=Some Artist,label:100=Some Label"
 */
export const applyEntityNamesFromUrlParam = (
  searchTerms: SearchTerm[],
  namesParam: string | null | undefined,
): SearchTerm[] => {
  if (!namesParam) return searchTerms
  const nameMap: Record<string, string> = {}
  namesParam.split(',').forEach((entry) => {
    const eqIdx = entry.indexOf('=')
    if (eqIdx > 0) {
      nameMap[entry.slice(0, eqIdx)] = decodeURIComponent(entry.slice(eqIdx + 1))
    }
  })
  return searchTerms.map((term) => {
    if (term.type !== 'text' && nameMap[term.value]) {
      return { ...term, name: nameMap[term.value] }
    }
    return term
  })
}

const getTrackBpms = (track: MatchableTrack): number[] => {
  const raw = Array.isArray(track.bpms)
    ? track.bpms
    : Array.isArray(track.stores)
      ? Array.from(new Set(track.stores.map((s) => s?.bpm)))
      : []
  return raw.filter((b) => b !== null && b !== undefined && !Number.isNaN(b)).map(Number)
}

const matchTrackText = (track: MatchableTrack, text: string): boolean => {
  const haystack = [
    ...(track.artists || []).map((a) => a?.name),
    track.title,
    ...(track.keys || []).map((k) => k?.key),
    ...(track.releases || []).map((r) => r?.name),
    ...(track.labels || []).map((l) => l?.name),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  return haystack.includes(text.toLowerCase())
}

// Local (client-side) match used by the cart filter. The global search runs the
// same term syntax server-side; this mirrors the behaviour against the tracks
// already loaded in the browser. `key:~` falls back to exact match because the
// chord-number compatibility data is not shipped to the client.
export const trackMatchesTerm = (track: MatchableTrack, term: SearchTerm): boolean => {
  switch (term.type) {
    case 'text':
      return matchTrackText(track, term.value)
    case 'artist':
      return (track.artists || []).some((a) => a?.id === term.id)
    case 'label':
      return (track.labels || []).some((l) => l?.id === term.id)
    case 'release':
      return (track.releases || []).some((r) => r?.id === term.id)
    case 'track':
      return track.id === term.id
    case 'genre':
      return (track.genres || []).some((g) => g?.id === term.id)
    case 'bpm': {
      const bpms = getTrackBpms(track)
      if (term.min !== undefined) return bpms.some((b) => b >= term.min! && b <= (term.max as number))
      if (term.fuzzy)
        return bpms.some(
          (b) => Math.min(Math.abs(b - term.bpm!), Math.abs(b * 2 - term.bpm!), Math.abs(b - term.bpm! * 2)) < 5,
        )
      return bpms.some((b) => b === term.bpm)
    }
    case 'cart':
      return true
    case 'key': {
      const keys = (track.keys || []).map((k) => (k?.key || '').toLowerCase())
      return keys.includes(term.key!.toLowerCase())
    }
    default:
      return true
  }
}

export const trackMatchesAllTerms = (track: MatchableTrack, terms: SearchTerm[] | null | undefined): boolean => {
  if (!terms || terms.length === 0) return true
  return terms.every((t) => trackMatchesTerm(track, t))
}

export const findCartSearchTerm = (searchTerms: SearchTerm[] | null | undefined): SearchTerm | undefined =>
  (searchTerms || []).find((term) => term.type === 'cart')
