import { updateDateAddedScore, updateDateReleasedScore } from '../../scores'
export const fetchOperation =
  <Job, Result>(fn: (job: Job) => Promise<Result>) =>
  async (job: Job) => {
  const result = await fn(job)
  await updateDateReleasedScore()
  await updateDateAddedScore()
  return result
}
