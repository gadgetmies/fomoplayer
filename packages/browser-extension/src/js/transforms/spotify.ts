/// <reference path="../../../types/partial.lenses.d.ts" />
// The store payloads are untrusted JSON that these lenses reshape; their shape is not modelled, so lens
// callbacks take `any`.
import * as L from 'partial.lenses'
import * as R from 'ramda'

const urlLens = ['external_urls', 'spotify']
const trackArtistsLens = L.branch({
  artists: [
    L.elems,
    L.pick({
      name: 'name',
      id: 'id',
      url: urlLens,
      role: R.always('author'),
      genres: ['genres', L.values, (genre: any) => ({ name: genre, id: genre })],
    }),
  ],
  // , TODO
  // remixers: [
  //   L.elems,
  //   L.pick({
  //     ...sharedArtistPropsLens,
  //     role: R.always('remixer')
  //   })
  // ]
})

const previewLens = [
  'preview_url',
  L.pick({
    format: R.always('mp3'),
    url: [],
  }),
]

const padDate = (date: any) => (date.length > 7 ? date : date.length > 4 ? `${date}-01` : `${date}-01-01`)
const releaseDateLens = (releaseDate: any) => {
  return R.always(padDate(releaseDate))
}

export const spotifyAlbumTracksTransform = L.collect([
  L.elems,
  L.choose(({ release_date, name, id, href, external_ids: { isrc } }: any) => [
    'tracks',
    'items',
    L.elems,
    L.choose((_, i) =>
      L.pick({
        title: ['name', (name: any) => name.replace(/( - original mix)|( - .* remix)/gi, '')],
        version: ['name', (name: any) => (name.match(/ - (.* remix)/i) || [])[1]],
        id: ['id'],
        url: urlLens,
        artists: L.partsOf(trackArtistsLens),
        duration_ms: ['duration_ms'],
        previews: L.partsOf(previewLens),
        label: L.pick({ name: ['label'] }),
        released: releaseDateLens(release_date),
        published: releaseDateLens(release_date),
        release: R.always({ id, title: name, url: href, isrc }),
        isrc: ['external_ids', 'isrc'],
        track_number: L.ifElse(R.propEq('disc_number', 1), 'track_number', R.always(i + 1)),
        // TODO: release, released, published from album
        // TODO: get from properties
        // key: ['key', L.reread(bpKey => spotifyKeysToCamelot[bpKey])],
        store_details: [],
      }),
    ),
  ]),
])

const trackOrRoot = L.choices('track', [])

export const spotifyTracksTransform = L.collect([
  L.elems,
  L.pick({
    title: [trackOrRoot, 'name'],
    id: [trackOrRoot, 'id'],
    url: [trackOrRoot, urlLens],
    artists: L.partsOf(trackOrRoot, trackArtistsLens),
    duration_ms: [trackOrRoot, 'duration_ms'],
    release: [trackOrRoot, 'album', L.pick({ id: 'id', title: 'name', url: urlLens })],
    isrc: [trackOrRoot, 'external_ids', 'isrc'],
    track_number: 'track_number',
    released: [trackOrRoot, 'album', 'release_date', padDate],
    published: [L.choices('added_at', [trackOrRoot, 'album', 'release_date']), padDate],
    previews: L.partsOf([trackOrRoot, previewLens]),
    store_details: [],
  }),
])
