const normalizeOriginList = (origins: string[] = []) =>
  origins.filter(Boolean).map((origin) => origin.toLowerCase())

const parseOriginRegexes = (value?: string) =>
  (value || '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((pattern) => {
      const stripped = pattern.replace(/^\^/, '').replace(/\$$/, '')
      return new RegExp(`^(?:${stripped})$`)
    })

const createCorsOriginValidator = ({
  allowedOrigins = [],
  allowedOriginRegexes = [],
}: {
  allowedOrigins?: string[]
  allowedOriginRegexes?: RegExp[]
}) => {
  const exactOrigins = new Set(normalizeOriginList(allowedOrigins))

  return (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
    if (!origin) {
      callback(null, true)
      return
    }

    const normalizedOrigin = origin.toLowerCase()
    if (exactOrigins.has(normalizedOrigin) || allowedOriginRegexes.some((regex) => regex.test(normalizedOrigin))) {
      callback(null, true)
      return
    }

    callback(new Error(`CORS origin denied: ${origin}`))
  }
}

export { createCorsOriginValidator, parseOriginRegexes }
