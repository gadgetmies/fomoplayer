import * as R from 'ramda'
import React from 'react'
import { Link } from 'react-router-dom'
import type { Track, TrackArtist } from 'fomoplayer_shared/types'

// What the title and name helpers read of a track; full tracks, cart rows and sample items satisfy it.
export interface TitledTrack {
  title: string
  version?: string | null
}

export interface NamedEntity {
  id: number
  name: string
}

// The user's follows, as the app keeps them: `artists`, `labels`, ... each a list of `{ id }`.
export type FollowsLike = Record<string, { id: number }[] | undefined>

export type EntityClickHandler = (type: string, id: number, name: string, shift: boolean) => void

export const trackTitle = (track: TitledTrack | null | undefined): string =>
  track ? `${track.title} ${track.version ? `(${track.version})` : ''}` : ''
export const namesToString = (entities: { name: string }[], separator = ', ', lastSeparator = ' & '): string => {
  const names = entities.map(R.prop('name'))
  if (names.length === 1) return names[0]
  const tail = names.splice(-1)
  return `${names.join(separator)}${tail.map((name) => `${lastSeparator || separator} ${name}`).join('')}`
}
export const followableNameLinks = (
  followable: NamedEntity[],
  follows: FollowsLike | null | undefined,
  type: string,
  separator = ', ',
  lastSeparator = ' & ',
  onEntityClick: EntityClickHandler | null = null,
) => {
  const links = followable.map(({ id, name }) => (
    <Link
      className={follows && follows[`${type}s`]?.some(({ id: followableId }) => id === followableId) ? 'followed' : ''}
      key={`${type}-${id}`}
      to={`/search?q=${type}:${id}`}
      // Shift-click adds the entity to the current search; the tooltip is the only place that says so.
      title={onEntityClick ? `Search for ${name}. Shift-click to add to the search.` : undefined}
      onClick={(e) => {
        e.stopPropagation()
        if (onEntityClick && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault()
          onEntityClick(type, id, name, e.shiftKey)
        }
      }}
    >
      {name}
    </Link>
  ))
  if (links.length < 2) {
    return links[0]
  }
  const tail = links.splice(-1)
  return (
    <>
      {R.intersperse<React.ReactNode>(separator, links)}
      {lastSeparator || separator} {tail[0]}
    </>
  )
}

// "Artists - title", the parts in spans of their own, so a one-line layout can cut each short separately (the docked
// player bar); inline they read as one line of text
export const artistsAndTitle = (artists: React.ReactNode, title: React.ReactNode) => (
  <>
    <span className="track-title_artists">{artists}</span>
    <span className="track-title_separator"> - </span>
    <span className="track-title_name">{title}</span>
  </>
)

export const trackArtistsAndTitle = (
  track: Pick<Track, 'artists' | 'remixers'> & TitledTrack,
  follows: FollowsLike | null | undefined,
  onEntityClick: EntityClickHandler | null = null,
) =>
  artistsAndTitle(
    followableNameLinks(
      R.uniq([track.artists, track.remixers].flat()) || [],
      follows,
      'artist',
      ', ',
      ' & ',
      onEntityClick,
    ),
    trackTitle(track),
  )

export const trackArtistsAndTitleText = (track: { artists?: TrackArtist[] } & TitledTrack): string =>
  `${namesToString(track.artists || [])} - ${trackTitle(track)}`
