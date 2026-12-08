import { lstatSync, readdirSync } from 'fs'
import { join } from 'path'
import type { Router } from 'express'
import { queryStores } from './db'

const isDirectory = (source: string) => lstatSync(source).isDirectory()

const getDirectories = (source: string) =>
  readdirSync(source)
    .map((name) => join(source, name))
    .filter(isDirectory)

// The members of a store's `logic` module that the code outside the store modules calls. The stores' functions
// differ in what they accept and return (Bandcamp, Beatport and Spotify each take their own payloads), so the
// parameters and results are loose here.
export interface StoreLogic {
  storeName: string
  storeUrl: string
  getFollowDetails(details: { id: string; url: string; type: string }): Promise<any[]> // eslint-disable-line @typescript-eslint/no-explicit-any -- each store returns its own detail shape
  getArtistDetails(url: string): Promise<any> // eslint-disable-line @typescript-eslint/no-explicit-any -- each store returns its own detail shape
  getLabelName(arg: any): Promise<string> // eslint-disable-line @typescript-eslint/no-explicit-any -- takes a url object (Bandcamp) or an id (Beatport)
  getArtistTracks(arg: any): AsyncGenerator<any> // eslint-disable-line @typescript-eslint/no-explicit-any -- each store takes and yields its own shapes
  getLabelTracks(arg: any): AsyncGenerator<any> // eslint-disable-line @typescript-eslint/no-explicit-any -- each store takes and yields its own shapes
  getPlaylistTracks(arg: any): AsyncGenerator<any> // eslint-disable-line @typescript-eslint/no-explicit-any -- each store takes and yields its own shapes
  getPlaylistDetailsWithTracks?(url: string): Promise<any> // eslint-disable-line @typescript-eslint/no-explicit-any -- Spotify only
}

export interface StoreModule {
  router: Router
  logic: StoreLogic
}

const moduleEntries = getDirectories(__dirname).map((storeDir): [string, StoreModule] => {
  const storeName = storeDir.substring(storeDir.lastIndexOf('/') + 1)
  return [storeName, require(`${storeDir}/index`) as StoreModule]
})

export const modules: Record<string, StoreModule> = Object.fromEntries(moduleEntries)
export const getStoreDetails = queryStores
