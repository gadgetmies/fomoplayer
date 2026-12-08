import R = require('ramda')
import BPromise = require('bluebird')
import shared = require('fomoplayer_shared')

const logger = shared.logger(__filename)

// TODO: this returns undefined if the function call throws. Probably not the best design but needed in order
// TODO: to not get an uncaught exception
const safeCall = async <A extends unknown[], R>(fn: (...args: A) => R | Promise<R>, ...args: A) => {
  try {
    return await fn(...args)
  } catch (e: any) {
    // any thrown value; the logging reads Error and store-client fields
    logger.error(
      `safeCall failed for function: '${fn.name}' with arguments: '${JSON.stringify(args).substring(
        0,
        100,
      )}', ${JSON.stringify(e)?.substring(0, 100)}`,
      {
        ...e,
        message: e.message?.substring(0, 100),
        error: JSON.stringify(e.error)?.substring(0, 100),
      },
    )
  }
}

const processConcurrently = async <T, R>(
  arr: T[],
  fn: (item: T) => R | Promise<R>,
  bluebirdOptions: BPromise.ConcurrencyOption = { concurrency: 1 },
) => {
  return await BPromise.map(arr, async (item) => safeCall(fn, item), bluebirdOptions)
}

export const processChunks = async <T, R>(
  arr: T[],
  chunkSize: number,
  fn: (chunk: T[]) => R | Promise<R>,
  bluebirdOptions: BPromise.ConcurrencyOption = { concurrency: 1 },
) => {
  const res = await processConcurrently(R.splitEvery(chunkSize, arr), fn, bluebirdOptions)
  return R.flatten(res)
}
