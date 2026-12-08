import shared = require('fomoplayer_shared')
const { pg } = shared.db

// A radiator query's rows are stored in job_run and sent to the admin Radiator view with every run of the past week.
// A query listing rows instead of aggregating them (one row per missing preview, say) grew that to megabytes and froze
// the view, so a query returning more rows than this fails instead of storing them.
const MAX_RESULT_ROWS = 1000

const runRadiatorQuery = async (
  query: string,
  {
    queryRows = (q: string): PromiseLike<unknown[]> => pg.queryRowsAsync<unknown>(q),
    maxRows = MAX_RESULT_ROWS,
  }: { queryRows?: (query: string) => PromiseLike<unknown[]>; maxRows?: number } = {},
) => {
  try {
    const rows = await queryRows(query)
    if (rows.length > maxRows) {
      return {
        result: {
          error: `The query returned ${rows.length} rows, more than the ${maxRows} a radiator query may store. Aggregate its results.`,
        },
        success: false,
      }
    }
    return { result: rows, success: true }
  } catch (e) {
    return { result: [e], success: false }
  }
}

export { runRadiatorQuery, MAX_RESULT_ROWS }
