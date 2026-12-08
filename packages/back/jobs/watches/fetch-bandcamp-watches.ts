import { playlistFetchJob, labelFetchJob, artistFetchJob, fetchJobs } from './shared/logic'
import { storeUrl } from '../../routes/stores/bandcamp/logic'
import { fetchOperation } from './shared/fetch-operation'

export = (options: Record<string, unknown> = {}) =>
  fetchOperation(
    fetchJobs({
      artist: artistFetchJob(storeUrl, options),
      label: labelFetchJob(storeUrl, options),
      playlist: playlistFetchJob(storeUrl, options),
    }),
  )
