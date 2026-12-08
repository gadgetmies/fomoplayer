import { queryFollowRegexes } from '../shared/db/store'

export interface StoreUrlDetails {
  storeName: string
  id: string
  type: string
  url: string
}

export const getStoreDetailsFromUrls = async (urlStrings: string[], stores: string[] | undefined = undefined): Promise<StoreUrlDetails[]> => {
  // `as never`: queryFollowRegexes is still JavaScript, so TypeScript infers `undefined` for its `stores` default
  const regexes = await queryFollowRegexes(stores?.map((store) => store.toLowerCase()) as never)
  return urlStrings.map((url) => {
    for (const { storeName, regex, type } of regexes) {
      const match = url.match(new RegExp(regex))
      if (match) {
        const id = match[match.length - 1] // TODO: dangerous assumption that the id will be the last match
        return { storeName, id, type, url }
      }
    }
    throw new Error(`URL ${url} did not match any regex`)
  })
}

export const getStoreDetailsFromUrl = async (url: string, stores: string[] | undefined = undefined) =>
  (await getStoreDetailsFromUrls([url], stores))[0]
