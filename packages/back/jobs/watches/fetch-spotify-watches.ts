import { playlistFetchJob, labelFetchJob, artistFetchJob, fetchJobs } from './shared/logic'
import { storeUrl } from '../../routes/stores/spotify/logic'
import { fetchOperation } from './shared/fetch-operation'

export = fetchOperation(fetchJobs({ artist: artistFetchJob(storeUrl), playlist: playlistFetchJob(storeUrl) }))
