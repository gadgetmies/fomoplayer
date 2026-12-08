// Node 18+ ships a global fetch; no external dependency needed.
// If running on an older Node, an error will surface at runtime.

import { getApiKey, getApiUrl } from './config'

// The API's payloads are not typed yet, so JSON bodies are `any`.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ApiJson = any

type Params = Record<string, string | number | boolean | undefined>

// Cart tracks are read this many at a time (the API's maximum page).
const CART_PAGE_SIZE = 500

const definedParams = (params: Params): Record<string, string> => Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]))

class FomoPlayerClient {
  apiUrl: string
  apiKey: string | null

  constructor({ apiUrl, apiKey }: { apiUrl?: string; apiKey?: string } = {}) {
    this.apiUrl = apiUrl ?? getApiUrl()
    this.apiKey = apiKey ?? getApiKey(this.apiUrl)
  }

  async request(method: string, path: string, body?: unknown): Promise<Response> {
    if (!this.apiKey) {
      throw new Error(
        `Not logged in to ${this.apiUrl}. Run \`FOMOPLAYER_API_URL=${this.apiUrl} fomoplayer login\` ` +
          '(or `node packages/cli/bin/fomoplayer.js login` from the repository), or set FOMOPLAYER_API_KEY.',
      )
    }
    const url = `${this.apiUrl}${path}`
    const headers = {
      Authorization: `Bearer ${this.apiKey}`,
      'Content-Type': 'application/json',
    }

    const options: RequestInit = { method, headers }
    if (body !== undefined) {
      options.body = JSON.stringify(body)
    }

    const response = await fetch(url, options)

    if (!response.ok) {
      let responseBody: string
      try {
        responseBody = await response.text()
      } catch {
        responseBody = ''
      }
      throw new Error(
        `Request failed with status ${response.status}: ${responseBody}`,
      )
    }

    return response
  }

  get(path: string): Promise<Response> {
    return this.request('GET', path)
  }

  post(path: string, body?: unknown): Promise<Response> {
    return this.request('POST', path, body)
  }

  async getTracks(params: Params = {}): Promise<ApiJson> {
    return (await this.get(`/me/tracks?${new URLSearchParams(definedParams(params))}`)).json()
  }

  async markTrackHeard(id: number | string, heard = true): Promise<ApiJson> {
    return (await this.post(`/me/tracks/${id}`, { heard })).json()
  }

  async markAllHeard(heard = true, interval?: string): Promise<ApiJson> {
    return (await this.request('PATCH', '/me/tracks', { heard, interval })).json()
  }

  async undoHeard(since: string): Promise<Response> {
    return this.request('DELETE', `/me/tracks/heard?since=${encodeURIComponent(since)}`)
  }

  async getArtistFollows(params: Record<string, string> = {}): Promise<ApiJson> {
    return (await this.get(`/me/follows/artists?${new URLSearchParams(params)}`)).json()
  }

  async getLabelFollows(params: Record<string, string> = {}): Promise<ApiJson> {
    return (await this.get(`/me/follows/labels?${new URLSearchParams(params)}`)).json()
  }

  async getPlaylistFollows(params: Record<string, string> = {}): Promise<ApiJson> {
    return (await this.get(`/me/follows/playlists?${new URLSearchParams(params)}`)).json()
  }

  async addArtistFollows(follows: { url: string }[]): Promise<Response> {
    return this.post('/me/follows/artists', follows)
  }

  async addLabelFollows(follows: { url: string }[]): Promise<Response> {
    return this.post('/me/follows/labels', follows)
  }

  async addPlaylistFollows(follows: { url: string }[]): Promise<Response> {
    return this.post('/me/follows/playlists', follows)
  }

  async setFollowStarred(type: string, id: number | string, starred: boolean): Promise<Response> {
    return this.request('PUT', `/me/follows/${type}/${id}`, { starred })
  }

  async getCarts(): Promise<ApiJson> {
    return (await this.get('/me/carts')).json()
  }

  // One page of a cart's tracks when a limit is given, otherwise every track (the API returns at most a page at a time).
  async getCartTracks(
    cartId: number | string,
    { offset, limit, store }: { offset?: number; limit?: number; store?: string } = {},
  ): Promise<ApiJson[]> {
    const cartPath = (o: number | undefined, l: number) =>
      `/me/carts/${cartId}?${new URLSearchParams(definedParams({ offset: o, limit: l, store }))}`
    if (limit !== undefined) return ((await (await this.get(cartPath(offset, limit))).json()) as ApiJson).tracks
    const tracks: ApiJson[] = []
    for (;;) {
      const { tracks: pageTracks, page } = (await (
        await this.get(cartPath((offset ?? 0) + tracks.length, CART_PAGE_SIZE))
      ).json()) as ApiJson
      tracks.push(...pageTracks)
      if (pageTracks.length < CART_PAGE_SIZE || (offset ?? 0) + tracks.length >= page.total) return tracks
    }
  }

  async createCart(name: string): Promise<ApiJson> {
    return (await this.post('/me/carts', { name })).json()
  }

  async deleteCart(id: number | string): Promise<Response> {
    return this.request('DELETE', `/me/carts/${id}`)
  }

  async getArtistIgnores(): Promise<ApiJson> {
    return (await this.get('/me/ignores/artists')).json()
  }

  async getLabelIgnores(): Promise<ApiJson> {
    return (await this.get('/me/ignores/labels')).json()
  }

  async addArtistIgnore(id: number | string): Promise<Response> {
    return this.post('/me/ignores/artists', [id])
  }

  async addLabelIgnore(id: number | string): Promise<Response> {
    return this.post('/me/ignores/labels', [id])
  }

  async addReleaseIgnore(id: number | string): Promise<Response> {
    return this.post('/me/ignores/releases', [id])
  }

  async removeArtistIgnore(id: number | string): Promise<Response> {
    return this.request('DELETE', `/me/ignores/artists/${id}`)
  }

  async removeLabelIgnore(id: number | string): Promise<Response> {
    return this.request('DELETE', `/me/ignores/labels/${id}`)
  }

  async getNotifications(): Promise<ApiJson> {
    return (await this.get('/me/notifications')).json()
  }

  async getSearchNotifications(): Promise<ApiJson> {
    return (await this.get('/me/notifications/search')).json()
  }

  async addSearchNotification(string: string, store?: string): Promise<Response> {
    return this.post('/me/notifications/search', { string, store })
  }

  async removeSearchNotification(id: number | string): Promise<Response> {
    return this.request('DELETE', `/me/notifications/search/${id}`)
  }

  async getScoreWeights(): Promise<ApiJson> {
    return (await this.get('/me/score-weights')).json()
  }

  async setScoreWeights(weights: unknown): Promise<Response> {
    return this.request('PATCH', '/me/score-weights', weights)
  }

  async getSettings(): Promise<ApiJson> {
    return (await this.get('/me/settings')).json()
  }

  async setEmail(email: string): Promise<Response> {
    return this.request('PATCH', '/me/settings', { email })
  }

  async listApiKeys(): Promise<ApiJson> {
    return (await this.get('/me/api-keys')).json()
  }

  async revokeApiKey(id: number | string): Promise<Response> {
    return this.request('DELETE', `/me/api-keys/${id}`)
  }

  async getSchema(): Promise<ApiJson> {
    return (await this.get('/me/query/schema')).json()
  }

  async executeQuery(sql: string): Promise<ApiJson> {
    return (await this.post('/me/query', { sql })).json()
  }

  async search(type: string, query: string): Promise<ApiJson[]> {
    if (type === 'tracks') {
      return ((await (await this.get(`/tracks?${new URLSearchParams({ q: query })}`)).json()) as ApiJson).tracks
    }
    const all: ApiJson[] = type === 'artists' ? await this.getArtistFollows() : await this.getLabelFollows()
    const q = query.toLowerCase()
    return all.filter((r) => JSON.stringify(r).toLowerCase().includes(q))
  }
}

export { FomoPlayerClient }
