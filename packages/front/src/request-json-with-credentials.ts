import config from './config'

const defaultStores = ['beatport', 'bandcamp']

export interface RequestOptions {
  /** Absolute or origin-relative URL; wins over `path`. */
  url?: string
  /** Path below the API URL. */
  path?: string
  method?: string
  body?: unknown
  headers?: Record<string, string>
  signal?: AbortSignal
  /** Narrows the request to these stores; null or an empty list sends none. */
  stores?: string[] | null
}

const resolveStoresForRequest = ({
  search,
  hostname,
  isPreviewEnv,
}: {
  search: string
  hostname: string
  isPreviewEnv: boolean
}): string[] => {
  const searchParams = new URLSearchParams(search)
  const storesFromParams = searchParams.getAll('store')
  const storesFromHost = isPreviewEnv ? [] : hostname.split('.').slice(0, -2)
  return [storesFromParams, storesFromHost, defaultStores].find((storeNames) => storeNames.length > 0) as string[]
}

const stores = resolveStoresForRequest({
  search: window.location.search,
  hostname: window.location.hostname,
  isPreviewEnv: config.isPreviewEnv,
})

// The response body's shape is up to the caller: `T` names it, `any` is the default for untyped callers.
const requestJSONwithCredentials = <T = any>(options: RequestOptions): Promise<T> =>
  requestWithCredentials(options).then(async (res) => {
    return (await res.json()) as T
  })

const resolveRequestUrl = (value: string) => {
  try {
    return new URL(value)
  } catch (e) {
    const origin = window?.location?.origin || 'http://localhost'
    return new URL(value, origin)
  }
}

// `stores` narrows the request to some of the app's stores (e.g. a cart's store tab); by default every request carries
// the app's stores.
const requestWithCredentials = async ({
  url: requestedUrl,
  path,
  method = 'GET',
  body,
  headers,
  signal,
  stores: requestStores = stores,
}: RequestOptions): Promise<Response> => {
  const resolvedUrl = requestedUrl ? requestedUrl : `${config.apiURL}${path}`
  let url = new URL(resolvedUrl, window.location.origin)

  if (requestStores) {
    const urlSearchParams = new URLSearchParams(url.search)
    requestStores.forEach((s) => urlSearchParams.append('store', s))
    url.search = urlSearchParams.toString()
  }

  const res = await fetch(url, {
    method,
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'include',
    signal,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      ...headers,
    },
  })

  if (res.ok) {
    return res
  } else {
    console.error('Request failed', res)
    const error: Error & { response?: Response } = new Error('Request failed')
    error.response = res
    throw error
  }
}

export { requestJSONwithCredentials, requestWithCredentials, resolveStoresForRequest }
