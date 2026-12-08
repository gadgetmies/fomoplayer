/// <reference path="../../../types/partial.lenses.d.ts" />
// The store payloads are untrusted JSON that these lenses reshape; their shape is not modelled, so lens
// callbacks take `any`.
import * as L from 'partial.lenses'
import * as R from 'ramda'

const idToString = (id: any) => id.toString()

const beatportUrl =
  (type: any) =>
  ({ id, slug }: any) =>
    `https://www.beatport.com/${type}/${slug}/${id}`

const sharedArtistPropsLens = {
  name: 'name',
  id: ['id', L.reread((n) => n.toString(10))],
  url: [L.props('slug', 'id'), L.reread(beatportUrl('artist'))],
}

// Genres are keyed by Beatport's numeric id rather than the slug, which is
// neither unique nor stable. Genre and sub-genre ids are separate sequences, so
// the key is namespaced like the v4 API path: `genres/1`, `sub-genres/228`.
const genreLens = (kind: any) => [
  L.when((genre) => genre?.id != null),
  L.pick({ name: 'name', id: ['id', L.reread((id) => `${kind}/${id}`)], url: 'url' }),
]

const removeOriginalMix = L.cond([R.equals('Original Mix'), L.zero], [[]])

const trackTransform = L.pick({
  title: 'name',
  version: ['mix_name', removeOriginalMix],
  id: ['id', L.reread(idToString)],
  url: [L.props('slug', 'id'), L.reread(beatportUrl('track'))],
  artists: L.partsOf(
    L.branch({
      artists: [
        L.elems,
        L.pick({
          ...sharedArtistPropsLens,
          role: R.always('author'),
        }),
      ],
      remixers: [
        L.elems,
        L.pick({
          ...sharedArtistPropsLens,
          role: R.always('remixer'),
        }),
      ],
    }),
  ),
  // The v4 API (and newer page props) name the sub-genre `sub_genre`; older page
  // props used `subgenre`. Collect the genre and whichever sub-genre is present.
  genres: L.partsOf(
    L.branch({ genre: genreLens('genres'), sub_genre: genreLens('sub-genres'), subgenre: genreLens('sub-genres') }),
  ),
  duration_ms: 'length_ms',
  release: [
    L.partsOf(
      L.branch({
        release: [
          L.pick({
            id: ['id', L.reread(idToString)],
            title: 'name',
            url: [L.props('slug', 'id'), L.reread(beatportUrl('release'))],
          }),
        ],
        catalog_number: [],
      }),
    ),
    ([release, catalog_number]: any) => {
      return { catalog_number, ...release }
    },
  ],
  released: ['new_release_date'], // TODO: move to release?
  published: ['publish_date'],
  purchased: ['purchase_date'],
  previews: L.partsOf([
    L.pick({
      format: R.always('mp3'),
      url: ['sample_url'],
      start_ms: 'sample_start_ms',
      end_ms: 'sample_end_ms',
    }),
  ]),
  label: [
    'release',
    'label',
    L.pick({
      id: ['id', L.reread(idToString)],
      name: 'name',
      url: [L.props('slug', 'id'), L.reread(beatportUrl('label'))],
    }),
  ],
  waveform: [
    L.pick({
      url: ['image', 'uri'],
      start_ms: R.always(0),
      end_ms: 'length_ms',
    }),
  ],
  key: [
    'key',
    L.cond([
      R.complement(R.equals(null)),
      L.reread(({ camelot_number, camelot_letter }: any) => `${camelot_number}${camelot_letter}`),
    ]),
  ],
  bpm: 'bpm',
  isrc: 'isrc',
  track_number: 'number',
  store_details: [],
})

export const beatportTrackTransform = L.get(trackTransform)

// Beatport v4 catalog list endpoints return plain track objects under `results`
// (same field shape the page __NEXT_DATA__ carried). Keep only playable tracks.
export const beatportV4TracksTransform = (results: any) =>
  (results || []).filter((track: any) => track && track.sample_url).map(L.get(trackTransform))

export const beatportTracksTransform = L.collect([
  L.choices('props', []),
  'pageProps',
  'dehydratedState',
  'queries',
  L.elems,
  'state',
  'data',
  L.choices(['results', L.filter(R.prop('sample_url')), L.elems], [L.satisfying(R.prop('sample_url'))]),
  trackTransform,
])

export const beatportLibraryTransform = L.collect([
  // TODO: ensure this works on the new site + add catalog number, track number and isrc
  L.choices('props', []),
  'pageProps',
  'dehydratedState',
  'queries',
  L.elems,
  'state',
  'data',
  'results',
  L.elems,
  trackTransform,
])
