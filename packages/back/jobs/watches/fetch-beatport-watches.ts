import { playlistFetchJob, labelFetchJob, artistFetchJob, fetchJobs } from './shared/logic'
import { storeUrl } from '../../routes/stores/beatport/logic'
import { fetchOperation } from './shared/fetch-operation'

export = fetchOperation(
  fetchJobs({ artist: artistFetchJob(storeUrl), label: labelFetchJob(storeUrl), playlist: playlistFetchJob(storeUrl) }),
)
