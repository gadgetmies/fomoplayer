import { BadRequest } from './httpErrors'
import { queryStoreRegexes, queryStoreName } from './db/store'
import { modules as storeModules } from '../stores/store-modules'

// TODO: share logic with stores/logic.js
export const getStoreModuleForUrl = async (url: string) => {
  const storesRegexes = await queryStoreRegexes()
  const matchingStore = storesRegexes
    .map(({ name, regex: regexes }) =>
      Object.entries(regexes).map(([type, regex]) => {
        // TODO(types): `playlist` is an array of { typeId, regex }, not a pattern; String.match turns it into the
        // pattern "[object Object]". Kept as it is.
        const urlMatch = url.match(regex as string)
        return { match: urlMatch !== null, type, name }
      }),
    )
    .flat()
    .find(({ match }) => match)

  if (matchingStore === undefined) {
    throw new BadRequest(`Invalid URL ${url}`)
  }

  return storeModules[matchingStore.name]
}

// TODO: share logic with stores/logic.js
export const getStoreModuleForArtistByUrl = async (artistUrl: string) => {
  const storesRegexes = await queryStoreRegexes()
  const matchingStore = storesRegexes.find(({ regex: { artist: artistRegex } }) => {
    const urlMatch = artistUrl.match(artistRegex)
    return urlMatch !== null
  })

  if (matchingStore === undefined) {
    throw new BadRequest(`Invalid artist URL ${artistUrl}`)
  }

  return storeModules[matchingStore.name]
}

// TODO: share logic with stores/logic.js
export const getStoreModuleForLabelByUrl = async (labelUrl: string) => {
  const storesRegexes = await queryStoreRegexes()

  const matchingStore = storesRegexes.find(({ regex: { label: labelRegex } }) => {
    const urlMatch = labelUrl.match(labelRegex)
    return urlMatch !== null
  })

  if (matchingStore === undefined) {
    throw new BadRequest(`Invalid label URL ${labelUrl}`)
  }

  return storeModules[matchingStore.name]
}

// TODO: share logic with stores/logic.js
export const getStoreModuleForPlaylistByUrl = async (playlistUrl: string) => {
  const storeRegexes = await queryStoreRegexes()
  let matchingStore = undefined
  let matchingRegex = undefined

  for (const store of storeRegexes) {
    matchingRegex = store.regex.playlist.find(({ regex }) => {
      return playlistUrl.match(regex) !== null
    })

    if (matchingRegex !== undefined) {
      matchingStore = store
      break
    }
  }

  if (matchingStore === undefined) {
    throw new BadRequest(`Invalid playlist URL ${playlistUrl}`)
  }

  return { module: storeModules[matchingStore.name], typeId: matchingRegex!.typeId }
}

// TODO: share logic with stores/logic.js
export const getStoreModuleForStoreId = async (storeId: number) => {
  const storeName = await queryStoreName(storeId)
  return storeModules[storeName]
}
