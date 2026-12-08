import type { NotificationAudioSample } from 'fomoplayer_shared/types'

// Where the current track is playing from and which tracks next / previous step through. Next follows the list the
// track was started from, not the list on screen: the live list while it is on screen (so paging and heard state stay
// current), otherwise the snapshot taken when playback started.

const DISCOVER_LABELS: Record<string, string> = { new: 'New', recent: 'Recent', heard: 'Heard' }

// Where a list of tracks comes from: `key` identifies it, `path` is the address that shows it.
export interface PlaySource {
  key: string
  label: string
  path: string
}

export interface QueueLocation {
  pathname?: string
  search?: string
}

// A track as the queue sees it; the full tracks of the lists satisfy it.
export interface QueueTrack {
  id: number | string
}

// The list a track started playing from: its source and the snapshot of the tracks taken at that time.
export interface PlayingFrom<T extends QueueTrack = QueueTrack> {
  source?: PlaySource | null
  tracks?: T[]
}

// The list on screen: its source (null when it has none) and live tracks.
export interface OnScreen<T extends QueueTrack = QueueTrack> {
  source?: PlaySource | null
  tracks?: T[]
}

export const samplesSource: PlaySource = { key: 'samples', label: 'Audio samples', path: '/notifications/samples' }

// The source for the list on screen. `location` is `{ pathname, search }`, used for searches so the link keeps the
// filters.
export const listSource = ({
  listState,
  selectedCart,
  location,
}: {
  listState: string
  selectedCart?: { uuid: string; name: string } | null
  location?: QueueLocation | null
}): PlaySource | null => {
  if (DISCOVER_LABELS[listState]) {
    return { key: listState, label: `Discover · ${DISCOVER_LABELS[listState]}`, path: `/tracks/${listState}` }
  }
  if (listState === 'carts' && selectedCart) {
    return {
      key: `cart:${selectedCart.uuid}`,
      label: `Cart · ${selectedCart.name}`,
      path: `/carts/${selectedCart.uuid}`,
    }
  }
  if (listState === 'search') {
    const search = location?.search || ''
    const query = new URLSearchParams(search).get('q') || ''
    return { key: `search:${search}`, label: `Search · ${query}`, path: `/search/${search}` }
  }
  return null
}

// Whether the view on screen is the one the track plays from, so the player need not link back to it: the list on
// screen is the source, or the address is the source's own (the notifications tabs, which have no list source).
export const isViewingSource = (
  source: PlaySource | null | undefined,
  { onScreenSource, location }: { onScreenSource?: PlaySource | null; location?: QueueLocation | null },
): boolean => {
  if (!source) return false
  if (onScreenSource && onScreenSource.key === source.key) return true
  return Boolean(location) && `${location!.pathname}${location!.search || ''}` === source.path
}

// `currentId` is the playing track: a live list that no longer holds it (reloaded to its first page) gives way to the
// snapshot that does, so next does not restart from the top of the list.
export const queueTracks = <T extends QueueTrack>(
  playingFrom: PlayingFrom<T> | null | undefined,
  onScreen: OnScreen<T> | null | undefined,
  currentId?: number | string,
): T[] => {
  if (!playingFrom?.source) return onScreen?.tracks || []
  const snapshot = playingFrom.tracks || []
  if (onScreen?.source && onScreen.source.key === playingFrom.source.key) {
    const live = onScreen.tracks || []
    const holds = (list: T[]) => list.some(({ id }) => id === currentId)
    if (currentId === undefined || holds(live) || !holds(snapshot)) return live
    return snapshot
  }
  return snapshot.length ? snapshot : onScreen?.tracks || []
}

// The track `step` positions away from `currentId`, skipping tracks `isPlayable` rejects, or null at either end.
// A current track missing from the list starts from the top.
export const stepInQueue = <T extends QueueTrack>(
  tracks: T[],
  currentId: number | string | undefined,
  step: number,
  isPlayable: (track: T) => boolean = () => true,
): T | null => {
  const currentIndex = tracks.findIndex(({ id }) => id === currentId)
  const direction = step < 0 ? -1 : 1
  let index = currentIndex === -1 ? (direction > 0 ? -1 : tracks.length) : currentIndex
  let remaining = Math.abs(step)
  while (remaining > 0) {
    index += direction
    if (index < 0 || index >= tracks.length) return null
    if (isPlayable(tracks[index])) remaining -= 1
  }
  return tracks[index]
}

// An uploaded audio sample as a track-like item the player can play. A sample with a waveform rendered at upload
// carries it and its duration as a preview spanning the whole sample; one without (rendering failed, or uploaded
// before waveforms were rendered) leaves start_ms null, so the player generates the waveform from the audio.
export const sampleAsTrack = ({
  id,
  url,
  filename,
  waveformUrl,
  durationMs,
}: Pick<NotificationAudioSample, 'id' | 'url' | 'filename'> &
  Partial<Pick<NotificationAudioSample, 'waveformUrl' | 'durationMs'>>) => ({
  id: `sample-${id}`,
  sampleId: id,
  kind: 'sample',
  title: filename,
  version: null,
  artists: [],
  remixers: [],
  labels: [],
  releases: [],
  keys: [],
  genres: [],
  stores: [],
  released: null,
  published: null,
  duration: durationMs ?? undefined,
  previews: [
    waveformUrl && durationMs
      ? {
          id: `sample-${id}`,
          store: 'sample',
          format: 'mp3',
          url,
          waveforms: [waveformUrl],
          start_ms: 0,
          end_ms: durationMs,
          length_ms: durationMs,
        }
      : { id: `sample-${id}`, store: 'sample', format: 'mp3', url, waveforms: [], start_ms: null, end_ms: null },
  ],
})

export const isSample = (track: object | null | undefined): boolean =>
  (track as { kind?: string } | null | undefined)?.kind === 'sample'

export type SampleTrack = ReturnType<typeof sampleAsTrack>
