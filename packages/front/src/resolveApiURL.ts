export interface ResolveApiURLOptions {
  apiURL: string
  rawApiURL?: string
  hostname?: string
  isBrowserRuntime: boolean
}

const isLocalhost = (hostname: string | undefined): boolean => hostname === 'localhost' || hostname === '127.0.0.1'

export default ({ apiURL, rawApiURL, hostname, isBrowserRuntime }: ResolveApiURLOptions): string => {
  if (rawApiURL) {
    return rawApiURL
  }

  if (isBrowserRuntime && !isLocalhost(hostname)) {
    return '/api'
  }

  return apiURL
}
