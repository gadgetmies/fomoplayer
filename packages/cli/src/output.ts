/**
 * Filters each row object to only include the specified fields.
 * Matching is case-insensitive against the row's own keys.
 *
 * If `fields` is undefined, null, or an empty array, all rows are
 * returned unchanged.
 */
export function filterFields(rows: Record<string, unknown>[], fields?: string[] | null): Record<string, unknown>[] {
  if (!fields || fields.length === 0) {
    return rows
  }

  const normalised = fields.map((f) => f.toLowerCase())

  return rows.map((row) => {
    const result: Record<string, unknown> = {}
    for (const key of Object.keys(row)) {
      if (normalised.includes(key.toLowerCase())) {
        result[key] = row[key]
      }
    }
    return result
  })
}

/**
 * Optionally filters rows to the given fields then prints them to stdout
 * as a pretty-printed JSON array.
 *
 */
export function printTable(rows: Record<string, unknown>[], fields?: string[] | null): void {
  const filtered = filterFields(rows, fields)
  process.stdout.write(JSON.stringify(filtered, null, 2) + '\n')
}
