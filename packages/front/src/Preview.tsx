import React, { Component } from 'react'
import * as R from 'ramda'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import * as L from 'partial.lenses'
import './Preview.css'
import Progress from './Progress'
import WaveformGenerator from 'waveform-generator-web'
import { requestWithCredentials } from './request-json-with-credentials'
import Collection from './Collection'
import Spinner from './Spinner'
import StoreIcon from './StoreIcon'
import { artistsAndTitle, followableNameLinks, namesToString, trackArtistsAndTitle, trackTitle } from './trackFunctions'
import { entityNamesToUrlParam } from './searchTerms'
import { getWaveformTimeline } from './waveformTimeline'
import CopyToClipboardButton from './CopyToClipboardButton'
import ShareLink from './ShareLink'
import { CartDropDownButton } from './CartDropDownButton'
import Popup from './Popup'
import { apiURL, serviceURL } from './config'
import { search } from './events'
import { colors } from 'fomoplayer_shared/theme'
import { Link } from 'react-router-dom'
import { isSample } from './playQueue'
import { formatDuration } from './duration'
import { hasAlignment } from './abTiming'
import ReviewButtons from './ReviewButtons'
import type { ReviewState } from './cartReview'
import type { AlignmentPair } from './abTiming'
import type { CartRecord } from './App'
import type { Cart } from 'fomoplayer_shared/types'
import type { FollowsLike, EntityClickHandler } from './trackFunctions'
import type { PlaySource } from './playQueue'
import type {
  StoreAuthorization,
  StoreDetails,
  TrackArtist,
  TrackGenre,
  TrackKey,
  TrackLabel,
  TrackRelease,
  TrackStore,
} from 'fomoplayer_shared/types'

// What the waveform draws: see getWaveformTimeline.
interface Timeline {
  waveform: string | undefined
  totalDuration: number
  startOffset: number
  endPosition: number | undefined
  shouldSkip: boolean | undefined
  toPositionPercent: (position: number) => number
}

// What the render methods share of the playing track and its cart state.
interface PreviewCtx {
  currentTrack: PreviewTrack | undefined
  previews: PreviewItem[]
  fullTracks: PreviewItem[] | undefined
  processingCart?: boolean
  inCart?: unknown
  removeLabel: string
  addLabel: string
  trackId: number | string | undefined
  currentCartId: number | string | undefined
  cartFilter: string
  onCartFilterChange: (cartFilter: string) => void
  onClearCartFilter: () => void
  shareLabel: string
  shareContent: string
  shareLink: string
  currentTrackStores: TrackStore[] | undefined
  searchString: string
}

// A preview of the playing item: a store's preview of a track, or the audio of an uploaded sample (store 'sample').
export interface PreviewItem {
  id: number | string
  format: string
  store: string
  url: string | null
  waveforms: string[]
  start_ms: number | null
  end_ms: number | null
  length_ms?: number | null
}

// What the player reads of the item it plays: a track of the lists, or an uploaded sample (see sampleAsTrack in
// playQueue.ts); a sample match also says which sample and preview it matched and where.
export interface PreviewTrack {
  id: number | string
  title: string
  version?: string | null
  artists: TrackArtist[]
  remixers: TrackArtist[]
  labels: TrackLabel[]
  releases?: TrackRelease[]
  genres: TrackGenre[]
  keys: TrackKey[]
  stores: TrackStore[]
  previews: PreviewItem[]
  duration?: number | string | null
  released: string | null
  published: string | null
  abPair?: AlignmentPair & { sampleId?: number | string; previewId?: number | string }
}

// The cart controls of the review of the playing track.
export interface ReviewControls {
  state: ReviewState
  onDecide: (state: ReviewState) => void
}

export interface PreviewProps {
  carts: CartRecord[]
  currentTrack?: PreviewTrack
  follows?: FollowsLike
  inCarts: { id: number }[]
  defaultCartId?: number
  inDefaultCart?: boolean
  inCurrentCart?: unknown
  selectedCartId?: number
  listState: string
  mode?: string
  newTracks: number | null
  processingCart?: boolean
  processingTrack?: number | string | null
  selectedCart?: CartRecord
  selectedCartIsPurchased?: boolean
  showHint?: boolean
  stores: StoreDetails[]
  togglingCurrentInCart?: boolean
  totalTracks: number | null
  isMobile?: boolean
  nextTrack?: PreviewTrack
  markHeard: (id: number | string) => unknown
  onCartButtonClick?: (trackId: number | string, cartId: number, inCart: boolean) => unknown
  onCreateCartClick?: (name: string) => Promise<Cart | undefined>
  onFollowClicked: () => void
  onHelpButtonClicked?: () => void
  onIgnoreClicked: (track: PreviewTrack | undefined) => void
  onMarkAllHeardClicked?: unknown
  onMarkPurchasedButtonClick?: (trackId: number) => unknown
  onNext: () => unknown
  onPlaybackFailed?: (track: PreviewTrack) => unknown
  onPlaybackStarted?: (track: PreviewTrack | undefined) => void
  onPlayPauseToggle: (playing: boolean, source?: string) => unknown
  onPrevious: () => unknown
  onToggleCurrentInCart?: unknown
  onAddEntityToSearch?: EntityClickHandler
  docked?: boolean
  playingFrom?: PlaySource | null
  reviewControls?: ReviewControls | null
}

interface PreviewState {
  playing: boolean
  position: number
  mp3Preview: PreviewItem | undefined
  waveform: string | undefined
  totalDuration: number | undefined
  previewUrl: string | undefined
  volume: number
  newCartName: string
  preferFullTracks: boolean
  nextDoubleClickStarted: boolean
  previousDoubleClickStarted: boolean
  cartFilter: string
  embeddingMissing: boolean
  dockedExpanded: boolean
  loading?: boolean
  mediaDurationMs?: number
  streamRefreshed?: boolean
  // TODO(types): nothing sets `authorizations`, so the Spotify full-track check in render never finds one.
  authorizations?: StoreAuthorization[]
}

const safePropEq = (prop: string, value: unknown) => R.pipe(R.defaultTo({}), R.propEq(value, prop))

class Preview extends Component<PreviewProps, PreviewState> {
  _playPauseSource: string | undefined
  playerRef = React.createRef<HTMLAudioElement>()
  // Seconds to seek to once the newly loaded source can play (where a sample match starts)
  _pendingSeek: number | null
  failedPreviewIds: Set<number | string>
  audioContext?: AudioContext
  previewCandidates: PreviewItem[] = []
  previewElement: HTMLDivElement | null = null

  constructor(props: PreviewProps) {
    super(props)

    this.state = {
      playing: false,
      position: 0,
      mp3Preview: undefined,
      waveform: undefined,
      totalDuration: undefined,
      previewUrl: undefined,
      volume: 100,
      newCartName: '',
      preferFullTracks: localStorage.getItem('preferFullTracks') === 'true',
      nextDoubleClickStarted: false,
      previousDoubleClickStarted: false,
      cartFilter: '',
      embeddingMissing: true,
      // The docked bar (Settings) shows its popup, or on phones the full panel
      dockedExpanded: false,
    }
    this._playPauseSource = undefined
    // Seconds to seek to once the newly loaded source can play (where a sample match starts)
    this._pendingSeek = null
    this.failedPreviewIds = new Set()
    if (window.AudioContext !== undefined) {
      this.audioContext = new AudioContext()
    }

    this.setVolume = this.setVolume.bind(this)

    const actionHandlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      ['play', () => this.setPlaying(true, 'media')],
      ['pause', () => this.setPlaying(false, 'media')],
      ['previoustrack', this.handlePreviousClick.bind(this)],
      ['nexttrack', this.handleNextClick.bind(this)],
      ['stop', () => this.setPlaying(false, 'media')],
      ['seekbackward', ({ seekOffset }: MediaSessionActionDetails) => this.scan.bind(this, -seekOffset!)],
      ['seekforward', ({ seekOffset }: MediaSessionActionDetails) => this.scan.bind(this, seekOffset!)],
      [
        'seekto',
        ({ seekTime }: MediaSessionActionDetails) => {
          this.getPlayer().currentTime = seekTime!
        },
      ],
    ]

    for (const [action, handler] of actionHandlers) {
      try {
        navigator.mediaSession.setActionHandler(action, handler)
      } catch (error) {
        console.log(`The media session action "${action}" is not supported yet.`)
      }
    }
  }

  setPlaying(playing: boolean, source?: string) {
    const sourceToUse = source || this._playPauseSource
    this._playPauseSource = undefined

    if (this.state.playing === playing && !sourceToUse) return

    this.setState({ playing })
    this.props.onPlayPauseToggle(playing, sourceToUse)
  }

  togglePlaying(source?: string) {
    this._playPauseSource = source
    this.setState({ playing: !this.state.playing })
  }

  getPlayer() {
    return this.playerRef.current as HTMLAudioElement
  }

  async updateTrack(track: PreviewTrack, preview: PreviewItem) {
    this.setState({
      position: 0,
      waveform: undefined,
      totalDuration: undefined,
      mediaDurationMs: undefined,
      mp3Preview: preview,
      previewUrl: undefined,
      streamRefreshed: false,
    })

    let url = preview.url as string
    if (!url) {
      url = await this.fetchPreviewUrl(preview)
    }

    this.setState({ previewUrl: url })
    const waveform = preview.waveforms[0] || this.getWaveform(track)
    if ((!waveform || preview.start_ms === null) && this.audioContext && preview.store !== 'bandcamp' && url) {
      await this.updateWaveform(url)
    } else {
      this.setState({ waveform })
    }
  }

  // refresh: the URL we got could not be played, so the backend looks it up again from the store.
  // prefetch: asked ahead for the next track, so it does not take priority over a listener's request.
  async fetchPreviewUrl(preview: PreviewItem, { refresh = false, prefetch = false } = {}) {
    const query = [refresh && 'refresh=true', prefetch && 'prefetch=true'].filter(Boolean).join('&')
    const res = await requestWithCredentials({
      path: `/stores/${preview.store}/previews/${preview.id}${query ? `?${query}` : ''}`,
    })
    const { url } = await res.json()
    return url
  }

  async prefetchTrack(track: PreviewTrack | undefined) {
    if (!track) return
    const previews = this.getMp3Previews(track, this.state.preferFullTracks)
    for (const preview of previews) {
      if (preview.url === null || (preview.store === 'bandcamp' && !preview.url.includes('token='))) {
        try {
          await this.fetchPreviewUrl(preview, { prefetch: true })
        } catch (e) {
          console.error('Pre-fetch failed', e)
        }
      }
    }
  }
  async componentDidUpdate(prevProps: PreviewProps, prevState: PreviewState) {
    // Leaving Settings hides the docked bar: collapse it, so it comes back collapsed
    if (prevProps.docked && !this.props.docked) this.setDockedExpanded(false)

    if (this.props.nextTrack !== prevProps.nextTrack) {
      this.prefetchTrack(this.props.nextTrack)
    }

    if (prevState.playing !== this.state.playing) {
      const player = this.getPlayer()
      if (player) {
        try {
          await player[this.state.playing ? 'play' : 'pause']()
        } catch (e) {
          console.error('Unable to set playback status', e)
          this.setState({ playing: false })
        }
      }
    }

    // The same track played as a sample match is a different item to play
    const playbackKey = (track: PreviewTrack | undefined) =>
      track ? `${track.id}|${track.abPair?.sampleId ?? ''}` : null
    if (playbackKey(prevProps.currentTrack) !== playbackKey(this.props.currentTrack)) {
      const nextTrack = this.props.currentTrack
      if (!nextTrack) return
      this.setState({ loading: true, embeddingMissing: true })
      const abPair = nextTrack.abPair
      this._pendingSeek = hasAlignment(abPair) ? abPair!.offsetSeconds! : null
      if (abPair) {
        // Commit an empty source first: when the match is the preview already loaded, setting the same URL again would not
        // reload the audio and the seek to the matched spot would never run
        await new Promise((resolve) => this.setState({ previewUrl: undefined }, resolve as () => void))
      }
      const candidates = this.getMp3Previews(nextTrack, this.state.preferFullTracks)
      // The match's offset is relative to the preview the sample matched, so play that preview
      const previews = abPair
        ? R.sortBy((preview) => (String(preview.id) === String(abPair.previewId) ? 0 : 1), candidates)
        : candidates
      console.log('[Preview] selecting preview', {
        trackId: nextTrack.id,
        previewCandidates: previews.length,
        storeSlugs: this.props.stores.map(({ storeName }) => storeName.toLowerCase()),
        firstPreview: previews[0] && {
          id: previews[0].id,
          store: previews[0].store,
          format: previews[0].format,
          hasUrl: Boolean(previews[0].url),
        },
      })

      this.previewCandidates = previews
      this.failedPreviewIds = new Set()
      await this.playFirstWorkingPreview(nextTrack)
    }

    if (prevState.previewUrl !== this.state.previewUrl) {
      const player = this.getPlayer()
      if (player) {
        player.currentTime = 0
        player.load()
      }
    }
  }

  // Try the track's previews in order, skipping ones that already failed for
  // this track. When none of them plays, report the failure so the player can
  // flag the track and move on to the next one.
  async playFirstWorkingPreview(track: PreviewTrack) {
    this.setState({ loading: true })
    for (const preview of this.previewCandidates) {
      if (this.failedPreviewIds.has(preview.id)) continue
      if (this.props.currentTrack?.id !== track.id) return
      try {
        await this.updateTrack(track, preview)
        this.setState({ loading: false, playing: true })
        return
      } catch (e) {
        console.error('[Preview] updateTrack failed', e)
        this.failedPreviewIds.add(preview.id)
      }
    }

    if (this.props.currentTrack?.id !== track.id) return
    console.warn('[Preview] no playable preview for track', track.id)
    this.setState({ loading: false, playing: false })
    await this.props.onPlaybackFailed?.(track)
  }

  getMp3Previews(track: PreviewTrack, preferFullTracks = false): PreviewItem[] {
    const storeSlugs = this.props.stores.map(({ storeName }) => storeName.toLowerCase())
    return L.collect(
      [
        'previews',
        L.choices(
          [
            L.normalize(R.sortBy(L.get(['length_ms', (l: number) => (preferFullTracks ? -l : l)]))),
            L.ifElse(R.isEmpty, L.zero, []),
          ],
          [],
        ),
        L.satisfying(safePropEq('format', 'mp3')),
        L.satisfying(
          (preview: PreviewItem) => preview && (preview.store === 'sample' || storeSlugs.includes(preview.store)),
        ),
      ],
      track,
    )
  }

  getFirstMp3Preview(track: PreviewTrack, preferFullTracks = false): PreviewItem | undefined {
    const storeSlugs = this.props.stores.map(({ storeName }) => storeName.toLowerCase())
    return L.get(
      [
        'previews',
        L.choices(
          [
            L.filter(({ store }: PreviewItem) => (preferFullTracks ? store === 'bandcamp' : store !== 'bandcamp')),
            L.ifElse(R.isEmpty, L.zero, []),
          ],
          [],
        ),
        L.satisfying(safePropEq('format', 'mp3')),
        L.satisfying(
          (preview: PreviewItem) => preview && (preview.store === 'sample' || storeSlugs.includes(preview.store)),
        ),
      ],
      track,
    )
  }

  getWaveform(track: PreviewTrack) {
    const preview = this.getFirstMp3Preview(track, this.state.preferFullTracks)
    return preview?.waveforms?.[0]
  }

  async updateWaveform(previewUrl: string) {
    try {
      const blob = await fetch(previewUrl).then((r) => r.blob())
      const fileArrayBuffer = await blob.arrayBuffer()
      const waveformGenerator = new WaveformGenerator(fileArrayBuffer)
      const pngWaveformURL = await waveformGenerator.getWaveform({
        waveformWidth: 1024,
        waveformHeight: 170,
        waveformColor: '#cbcbcb',
      } as Parameters<WaveformGenerator['getWaveform']>[0])

      const audioBuffer = await this.audioContext!.decodeAudioData(fileArrayBuffer)
      this.setState({ waveform: pngWaveformURL, totalDuration: audioBuffer.duration * 1000 })
    } catch (e) {
      console.error(e)
    }
  }

  setVolume(volume: number) {
    this.setState({ volume: volume * 100 })
    this.getPlayer().volume = volume
  }

  scan(step: number) {
    this.getPlayer().currentTime = this.getPlayer().currentTime + step
  }

  play() {
    this.setPlaying(true)
    this.getPlayer().play()
    navigator.mediaSession.metadata = null
    navigator.mediaSession.playbackState = 'playing'
    navigator.mediaSession.metadata = new MediaMetadata({
      artist: `${namesToString(this.props.currentTrack!.artists)}`,
      title: this.props.currentTrack!.title,
    })
  }

  seekBackward() {
    this.scan(-this.getSeekDistance())
  }

  seekForward() {
    this.scan(this.getSeekDistance())
  }

  async handleNextClick() {
    const behavior = localStorage.getItem('mediaButtonBehavior')
    if (behavior === 'skip') {
      await this.props.onNext()
    } else {
      if (this.state.nextDoubleClickStarted) {
        this.setState({ nextDoubleClickStarted: false })
        await this.props.onNext()
      } else {
        const that = this
        this.setState({ nextDoubleClickStarted: true })
        setTimeout(() => {
          that.setState({ nextDoubleClickStarted: false })
        }, 200)
        this.seekForward()
      }
    }
  }

  async handlePreviousClick() {
    const behavior = localStorage.getItem('mediaButtonBehavior')
    if (behavior === 'skip') {
      if (this.getPlayer().currentTime > 2) {
        this.getPlayer().currentTime = 0
      } else {
        await this.props.onPrevious()
      }
    } else {
      if (this.state.previousDoubleClickStarted) {
        this.setState({ previousDoubleClickStarted: false })
        await this.props.onPrevious()
      } else {
        const that = this
        this.setState({ previousDoubleClickStarted: true })
        setTimeout(() => {
          that.setState({ previousDoubleClickStarted: false })
        }, 200)
        this.seekBackward()
      }
    }
  }

  getShouldSkip() {
    const mp3Preview = this.state.mp3Preview
    // A sample is the user's own clip: it is played whole, however long it is
    if (mp3Preview?.store === 'sample') return false
    const isLongPreview = mp3Preview && mp3Preview.end_ms! - mp3Preview.start_ms! > 130000
    return !this.state.preferFullTracks && isLongPreview
  }

  getPreviewDetails() {
    return this.state.mp3Preview
      ? this.getShouldSkip()
        ? {
            length_ms: this.state.mp3Preview.length_ms! * 0.4,
            start_ms: Math.max(this.state.mp3Preview.start_ms!, this.state.mp3Preview.length_ms! * 0.3),
            end_ms: Math.min(this.state.mp3Preview.end_ms!, this.state.mp3Preview.length_ms! * 0.7),
          }
        : {
            length_ms: this.state.mp3Preview.length_ms,
            start_ms: this.state.mp3Preview.start_ms,
            end_ms: this.state.mp3Preview.end_ms,
          }
      : null
  }

  getSeekDistance() {
    if (!this.props.currentTrack) return -1
    const previewDetails = this.getPreviewDetails()

    return (
      ((previewDetails ? (previewDetails.length_ms as number) : (this.props.currentTrack!.duration as number)) /
        5 /
        1000) |
      7
    )
  }

  onCartFilterChange(cartFilter: string) {
    this.setState({ cartFilter })
  }

  onClearCartFilter() {
    this.setState({ cartFilter: '' })
  }

  // Artists and title (with follow links), or the uploaded sample's name: in the panel and the docked bar
  renderTrackTitle() {
    const currentTrack = this.props.currentTrack
    return isSample(currentTrack)
      ? artistsAndTitle('Your sample', currentTrack!.title)
      : trackArtistsAndTitle(currentTrack!, this.props.follows, this.props.onAddEntityToSearch)
  }

  // The track's labels (with follow links) after a caption: "Labels:" in the panel's details, "On:" in the docked bar
  renderLabelsDetail(caption = 'Labels:') {
    const labels = this.props.currentTrack!.labels
    return (
      <>
        <span className="preview_label">{caption}</span>{' '}
        <span className="preview_detail">
          {labels?.length
            ? followableNameLinks(labels, this.props.follows, 'label', ', ', ' & ', this.props.onAddEntityToSearch)
            : null}
        </span>
      </>
    )
  }

  // Play / pause, previous and next: in the panel's button row and the docked bar's. Previous gives way on narrow
  // phones (Preview.css).
  renderPlaybackButtons() {
    const source = this.props.playingFrom ? ` in ${this.props.playingFrom.label}` : ''
    return (
      <>
        <button
          type="button"
          className="button button-playback"
          aria-label={this.state.playing ? 'Pause' : 'Play'}
          onClick={() => this.togglePlaying('ui')}
        >
          <FontAwesomeIcon icon={this.state.playing ? 'pause' : 'play'} />
        </button>
        <button
          type="button"
          className="button button-playback button-playback--previous"
          aria-label={`Previous${source}`}
          onClick={() => this.props.onPrevious()}
        >
          <FontAwesomeIcon icon="step-backward" />
        </button>
        <button
          type="button"
          className="button button-playback"
          aria-label={`Next${source}`}
          onClick={() => this.props.onNext()}
        >
          <FontAwesomeIcon icon="step-forward" />
        </button>
      </>
    )
  }

  // The waveform with its loading overlay, the embedding strip under it and Preview / Listen on its ends: the panel's
  // and the docked bar's, so the two stay alike. children holds what only one copy has (the panel's audio element);
  // placement keeps their radio ids apart.
  renderWaveform(
    ctx: PreviewCtx,
    {
      placement,
      timeline,
      children = null,
      className = '',
      testId,
    }: {
      placement: string
      timeline: Timeline
      children?: React.ReactNode
      className?: string
      testId?: string
    },
  ) {
    const { waveform, totalDuration, startOffset, endPosition, shouldSkip, toPositionPercent } = timeline
    const { currentTrack } = ctx
    return (
      <div className={`preview-wrapper ${className}`} style={{ position: 'relative' }} data-testid={testId}>
        <div
          className="waveform_container"
          style={{ flex: 5, position: 'relative' }}
          onMouseDown={(e) => this.seekFromWaveformClick(e, { totalDuration, startOffset, endPosition })}
        >
          {this.renderWaveformLayers({
            waveform,
            toPositionPercent,
            shouldSkip,
            startOffset,
            endPosition,
            totalDuration,
          })}
          {this.state.loading ? (
            <div onMouseDown={(e) => e.stopPropagation()} className="loading-overlay">
              <Spinner size="large" />
            </div>
          ) : null}
        </div>
        {children}
        {currentTrack ? (
          <>
            {/* Uploaded samples are not tracks and have no embedding */}
            {isSample(currentTrack) ? null : (
              <img
                style={{
                  width: '100%',
                  height: 2,
                  position: 'absolute',
                  bottom: -5,
                  border: '1px solid #000',
                  display: this.state.embeddingMissing ? 'none' : 'block',
                }}
                alt={'embedding'}
                src={`${apiURL}/tracks/${currentTrack.id}/embedding.png`}
                onError={(e) => {
                  this.setState({ embeddingMissing: true })
                }}
                onLoad={(e) => {
                  this.setState({ embeddingMissing: false })
                }}
              />
            )}
            {this.renderSourceSelect(ctx, placement)}
          </>
        ) : null}
      </div>
    )
  }

  // Seeks to the clicked spot of a waveform that spans the timeline (the panel's waveform or the docked bar's).
  seekFromWaveformClick(
    e: React.MouseEvent<HTMLElement>,
    { totalDuration, startOffset, endPosition }: Pick<Timeline, 'totalDuration' | 'startOffset' | 'endPosition'>,
  ) {
    // Nothing to map the click onto before the length of the audio is known
    if (e.button !== 0 || !totalDuration) return
    const boundingRect = e.currentTarget.getBoundingClientRect()
    const trackPositionPercent = (e.clientX - boundingRect.left) / e.currentTarget.clientWidth
    const clickedPosition = totalDuration * trackPositionPercent
    if (clickedPosition > endPosition! || clickedPosition < startOffset) {
      if (this.getShouldSkip()) {
        this.setState({ preferFullTracks: true })
      } else {
        return
      }
    }
    const previewPositionInSeconds = (clickedPosition - (this.getShouldSkip() ? 0 : startOffset)) / 1000
    this.getPlayer().currentTime = previewPositionInSeconds
  }

  // The waveform with the played part highlighted and the parts outside the preview dimmed, sized by its container
  renderWaveformLayers({ waveform, toPositionPercent, shouldSkip, startOffset, endPosition, totalDuration }: Timeline) {
    const edgeOverlayClass = shouldSkip ? 'waveform_clip-edge-overlay-skip' : 'waveform_clip-edge-overlay'
    return (
      <>
        {waveform ? (
          <img
            alt="waveform"
            src={waveform}
            className="waveform waveform-background"
            onDragStart={(e) => e.preventDefault()}
          />
        ) : (
          <div className="waveform waveform-background" />
        )}
        <div
          className="waveform waveform-position"
          style={{
            WebkitClipPath: `polygon(${toPositionPercent(0)}% 0, ${toPositionPercent(
              this.state.position,
            )}% 0, ${toPositionPercent(this.state.position)}% 100%, ${toPositionPercent(0)}% 100%)`,
            WebkitMaskImage: waveform ? `url(${waveform})` : 'none',
          }}
        />
        <div
          className={edgeOverlayClass}
          style={{ width: `${toPositionPercent(shouldSkip ? startOffset : 0)}%`, left: 0 }}
        />
        <div
          className={edgeOverlayClass}
          style={{ width: `${100 - (100 * endPosition!) / totalDuration}%`, right: 0 }}
        />
      </>
    )
  }

  // The track's actions (cart, find similar, follow, ignore, share): in the panel's button row, and split between the
  // docked bar ('buttons') and the popup above it ('share'). popupAbove opens their popups upwards, for the bar at the
  // bottom of the viewport.
  renderTrackActions(
    ctx: PreviewCtx,
    {
      popupAbove,
      include = 'all',
      sharePopupClassName = 'popup_content-left',
    }: { popupAbove: boolean; include?: 'all' | 'buttons' | 'share'; sharePopupClassName?: string },
  ) {
    const {
      currentTrack,
      processingCart,
      inCart,
      removeLabel,
      addLabel,
      trackId,
      currentCartId,
      cartFilter,
      onCartFilterChange,
      onClearCartFilter,
      shareLabel,
      shareContent,
      shareLink,
    } = ctx
    const buttons = (
      <>
        {this.props.mode === 'app' && this.props.reviewControls && (
          <ReviewButtons
            className="preview-review_buttons"
            state={this.props.reviewControls.state}
            onDecide={this.props.reviewControls.onDecide}
            compact={include === 'buttons'}
          />
        )}
        {this.props.mode !== 'app' ? null : this.props.togglingCurrentInCart ? (
          <div
            style={{
              height: '100%',
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
              padding: '0 9px 0 4px',
            }}
          >
            <Spinner size="large" color="#5A5A5A" />
          </div>
        ) : (
          <CartDropDownButton
            {...{
              processingCart,
              inCart,
              removeLabel,
              addLabel,
              trackId,
              currentCartId,
              cartFilter,
              onCartFilterChange,
              onClearCartFilter,
            }}
            carts={this.props.carts}
            inCarts={this.props.inCarts}
            selectedCartIsPurchased={this.props.selectedCartIsPurchased}
            onCartButtonClick={this.props.onCartButtonClick}
            onCreateCartClick={this.props.onCreateCartClick}
            onMarkPurchasedButtonClick={this.props.onMarkPurchasedButtonClick}
            disabled={!this.props.currentTrack}
            popupAbove={popupAbove}
          />
        )}
        <button
          disabled={this.state.embeddingMissing}
          onClick={() =>
            search({
              q: `track:~${currentTrack?.id}`,
              names: entityNamesToUrlParam([
                { type: 'track', value: `track:~${currentTrack?.id}`, name: trackTitle(currentTrack).trim() },
              ]),
              onlyNew: true,
            })
          }
          aria-label="Find similar"
          title="Find similar"
          className={
            'button button-push_button button-push_button-small button-push_button-primary preview-action_button preview-action_extra no-style-link'
          }
          style={{ lineHeight: 'normal' }}
        >
          <span className="button-push_button_icon">
            <FontAwesomeIcon icon="circle-nodes" />
          </span>{' '}
          <span className="button-push_button_label">
            <span className="preview-find-similar_long">Find similar</span>
            <span className="preview-find-similar_short">Similar</span>
          </span>
        </button>
        {this.props.mode === 'app' && (
          <>
            <button
              disabled={!currentTrack}
              onClick={this.props.onFollowClicked}
              aria-label="Follow"
              title="Follow"
              className={
                'button button-push_button button-push_button-small button-push_button-primary preview-action_button preview-action_extra'
              }
            >
              <span className="button-push_button_icon">
                <FontAwesomeIcon icon={'heart'} />
              </span>{' '}
              <span className="button-push_button_label">Follow</span>
            </button>
            <button
              disabled={!currentTrack}
              className={
                'button button-push_button button-push_button-small button-push_button-primary preview-action_button preview-action_extra'
              }
              onClick={() => {
                this.props.onIgnoreClicked(currentTrack)
              }}
              aria-label="Ignore"
              title="Ignore"
            >
              <span className="button-push_button_icon">
                <FontAwesomeIcon icon={'ban'} />
              </span>{' '}
              <span className="button-push_button_label">Ignore</span>
            </button>
          </>
        )}
      </>
    )
    const share = (
      <Popup
        className="preview-action_extra"
        anchor={
          <button
            className={'pill pill-button button-push_button-small popup-anchor'}
            aria-label="Share"
            style={{ height: '100%', margin: 0, border: '1px solid #000' }}
          >
            <span className="pill-button-contents">
              <span className="button-push_button_icon">
                <FontAwesomeIcon icon={'share'} />
              </span>{' '}
              <span className={'button-push_button_label'}>Share</span>
              {this.props.currentTrack && (
                <span className="preview-share_caret">
                  <FontAwesomeIcon icon={'caret-down'} />
                </span>
              )}
            </span>
          </button>
        }
        popupClassName={sharePopupClassName}
        popupAbove={popupAbove}
      >
        {currentTrack && (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <span
              className="pill pill-button-large pill-button"
              style={{ width: '100%', margin: 0, marginBottom: 4, boxSizing: 'border-box', border: 0 }}
            >
              <span className="pill-button-contents">
                <CopyToClipboardButton
                  title={shareLabel}
                  label={shareLabel}
                  content={shareContent}
                  style={{
                    width: '100%',
                    padding: '0 4px',
                    boxSizing: 'border-box',
                  }}
                />
              </span>
            </span>
            <ShareLink
              size={'large'}
              href={`https://telegram.me/share/url?url=${encodeURIComponent(
                shareLink,
              )}&text=${encodeURIComponent(shareContent)}`}
              icon={<FontAwesomeIcon icon={['fab', 'telegram']} />}
              label={'Share on Telegram'}
            />
            <ShareLink
              size={'large'}
              href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(
                shareLink,
              )}&t=${encodeURIComponent(shareContent)}`}
              icon={<FontAwesomeIcon icon={['fab', 'facebook']} />}
              label={'Share on Facebook'}
            />
            <ShareLink
              size={'large'}
              href={`https://twitter.com/intent/tweet?url=${encodeURIComponent(
                shareLink,
              )}&text=${encodeURIComponent(shareContent)}`}
              icon={<FontAwesomeIcon icon={['fab', 'twitter']} />}
              label={'Share on Twitter'}
            />
          </div>
        )}
      </Popup>
    )
    return (
      <>
        {include === 'share' ? null : buttons}
        {include === 'buttons' ? null : share}
      </>
    )
  }

  // Preview / Listen and the store whose audio plays, on the ends of a waveform: the panel's and the docked bar's.
  // placement keeps the radio ids and groups of the two copies apart.
  renderSourceSelect(ctx: PreviewCtx, placement: string) {
    const { previews, fullTracks } = ctx
    return (
      <>
        <div
          className={`preview-samples_container select-button select-button--container state-select-button--container noselect`}
          style={{ left: 2 }}
        >
          <input
            type="radio"
            id={`sample_select_state-preview-${placement}`}
            name={`sample-select-state-${placement}`}
            checked={!this.state.preferFullTracks}
            onChange={() => {
              localStorage.setItem('preferFullTracks', 'false')
              this.setState({ preferFullTracks: false })
            }}
          />
          <label
            htmlFor={`sample_select_state-preview-${placement}`}
            className={`select_button-button state-select_button-button select_button-button__small ${
              !this.state.preferFullTracks ? 'select_button-button__active' : ''
            }`}
            onClick={() => {
              localStorage.setItem('preferFullTracks', 'false')
              this.setState({ preferFullTracks: false })
            }}
          >
            Preview
          </label>{' '}
          {previews.length > 0 && (
            <div className="preview-icons-container select-icon--container" style={{ left: 2 }}>
              {previews
                ?.reduce<PreviewItem[]>(
                  (acc, cur) => (acc.some(({ store }) => store === cur.store) ? acc : [...acc, cur]),
                  [],
                )
                .map(({ id, store }) => (
                  <span key={id} onMouseDown={(e) => e.stopPropagation()}>
                    <input
                      type="radio"
                      id={`preview-${placement}-${id}`}
                      name={`preview-${placement}`}
                      defaultChecked={this.state.mp3Preview?.id === id}
                      onChange={this.onPreviewStoreClicked.bind(this, id)}
                    />
                    <label className="select-icon--icon" htmlFor={`preview-${placement}-${id}`}>
                      <StoreIcon code={store} />
                    </label>
                  </span>
                ))}
            </div>
          )}
        </div>

        <div
          className={`preview-samples_container select-button select-button--container state-select-button--container noselect`}
          style={{ right: 2 }}
        >
          <input
            type="radio"
            id={`sample_select_state-full_track-${placement}`}
            name={`sample-select-state-${placement}`}
            checked={this.state.preferFullTracks}
            onChange={() => {
              localStorage.setItem('preferFullTracks', 'true')
              this.setState({ preferFullTracks: true })
            }}
          />
          <label
            htmlFor={`sample_select_state-full_track-${placement}`}
            className={`select_button-button state-select_button-button select_button-button__small ${
              this.state.preferFullTracks ? 'select_button-button__active' : ''
            }`}
            onClick={() => {
              localStorage.setItem('preferFullTracks', 'true')
              this.setState({ preferFullTracks: true })
            }}
          >
            Listen
          </label>{' '}
          {fullTracks && fullTracks.length > 0 && (
            <div className="preview-icons-container select-icon--container">
              {fullTracks
                ?.reduce<PreviewItem[]>(
                  (acc, cur) => (acc.some(({ store }) => store === cur.store) ? acc : [...acc, cur]),
                  [],
                )
                .map(({ id, store }) => (
                  <span key={id} onMouseDown={(e) => e.stopPropagation()}>
                    <input
                      type="radio"
                      id={`preview-${placement}-${id}`}
                      name={`preview-${placement}`}
                      defaultChecked={this.state.mp3Preview?.id === id}
                      onChange={this.onPreviewStoreClicked.bind(this, id)}
                    />
                    <label className="select-icon--icon" htmlFor={`preview-${placement}-${id}`}>
                      <StoreIcon code={store} />
                    </label>
                  </span>
                ))}
            </div>
          )}
        </div>
      </>
    )
  }

  // Open the track in a store or search for it
  renderStoreLinks(ctx: PreviewCtx) {
    const { currentTrackStores, searchString } = ctx
    return (
      <div className="preview_links_container">
        <div className="preview_links_wrapper">
          <span className="preview_actions_title" style={{ whiteSpace: 'nowrap' }}>
            {this.props.stores.length === 1 ? 'Open in store' : 'Available on'}
          </span>
          <div className="available_on_list">
            {currentTrackStores?.map(({ name, url, release: { url: releaseUrl } }) => (
              <a
                key={url || releaseUrl!}
                href={url || releaseUrl || undefined}
                target="_blank"
                rel="noopener noreferrer"
                className={'pill pill-small pill-link pill-link-large preview-pill_link pill-link-expand'}
                style={{ display: 'flex', padding: '16px 8px' }}
              >
                <span className={`store-icon store-icon-${name.toLowerCase()}`} />{' '}
                <span className="pill-link-text">{name}</span>
                <FontAwesomeIcon icon={'square-arrow-up-right'} />
              </a>
            ))}
          </div>
        </div>
        {this.props.stores.length !== 1 && (
          <div className="preview_links_wrapper" style={{ paddingBottom: 8 }}>
            <span className="preview_actions_title">Search</span>
            <div style={{ display: 'flex', gap: 4 }} className="search_from_list">
              {this.props.stores
                ?.filter(({ storeName }) => currentTrackStores!.every(({ name }) => storeName !== name))
                .map(({ storeName, searchUrl }) => {
                  if (!searchUrl) return null
                  return (
                    <a
                      key={`${searchUrl}${searchString}`}
                      href={`${searchUrl}${searchString}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={'pill pill-small pill-link pill-link-large preview-pill_link pill-link-expand'}
                      style={{ display: 'flex', padding: '16px 8px' }}
                    >
                      <span className={`store-icon store-icon-${storeName.toLowerCase()}`} />{' '}
                      <span className="pill-link-text">{storeName}</span>
                      <FontAwesomeIcon icon={'square-arrow-up-right'} />
                    </a>
                  )
                })}
              <a
                href={`https://www.youtube.com/results?search_query=${searchString}`}
                target="_blank"
                rel="noopener noreferrer"
                className={'pill pill-small pill-link pill-link-large preview-pill_link pill-link-expand'}
                style={{ display: 'flex', padding: '16px 8px' }}
              >
                <FontAwesomeIcon icon={['fab', 'youtube']} /> <span className="pill-link-text">Youtube</span>
                <FontAwesomeIcon icon={'square-arrow-up-right'} />
              </a>
            </div>
          </div>
        )}
      </div>
    )
  }

  renderPlayingFrom() {
    const source = this.props.playingFrom
    if (!source) return null
    return (
      <div className="preview_playing-from">
        <span className="preview_label">From</span>{' '}
        <Link to={source.path} className="preview_playing-from-link" aria-label={`Back to ${source.label}`}>
          {source.label} <FontAwesomeIcon icon="arrow-left" />
        </Link>
      </div>
    )
  }

  // The docked bar's expand button: on wider screens it opens a popup above the bar's right end; on phones it swaps the
  // bar for the full player panel the track lists show.
  setDockedExpanded(open: boolean) {
    if (open === this.state.dockedExpanded) return
    this.setState({ dockedExpanded: open })
    if (open) {
      document.addEventListener('mousedown', this.onDocumentMouseDownWhileDockedExpanded)
      document.addEventListener('keydown', this.onKeyDownWhileDockedExpanded)
    } else {
      this.removeDockedExpandedListeners()
    }
  }

  removeDockedExpandedListeners() {
    document.removeEventListener('mousedown', this.onDocumentMouseDownWhileDockedExpanded)
    document.removeEventListener('keydown', this.onKeyDownWhileDockedExpanded)
  }

  // A press outside the player (and outside the popups its controls open, which live inside it) closes the controls
  onDocumentMouseDownWhileDockedExpanded = (e: MouseEvent) => {
    if (this.previewElement && !this.previewElement.contains(e.target as Node)) this.setDockedExpanded(false)
  }

  onKeyDownWhileDockedExpanded = (e: KeyboardEvent) => {
    if (e.key === 'Escape') this.setDockedExpanded(false)
  }

  componentWillUnmount() {
    this.removeDockedExpandedListeners()
  }

  // Behind the bar's expand button on wider screens, in a popup at its right end: share, then the store links
  renderDockedMore(ctx: PreviewCtx) {
    return (
      <>
        <div className="preview_actions_wrapper docked-player_share">
          {this.renderTrackActions(ctx, {
            popupAbove: false,
            include: 'share',
            // The bar's popup sits at the right edge of the viewport: share's own popup opens to its left
            sharePopupClassName: 'docked-player_share-popup',
          })}
        </div>
        <div className="docked-player_store-links">{this.renderStoreLinks(ctx)}</div>
      </>
    )
  }

  // The player on pages without a track list (Settings): a bar docked to the bottom of the viewport. The full panel,
  // with the one audio element, stays mounted but hidden so playback continues; on phones the expand button shows it.
  renderDockedBar({
    waveform,
    totalDuration,
    startOffset,
    endPosition,
    shouldSkip,
    toPositionPercent,
    ctx,
  }: Timeline & { ctx: PreviewCtx }) {
    const currentTrack = this.props.currentTrack
    const expanded = this.state.dockedExpanded
    return (
      <section className="docked-player" aria-label="Player">
        {expanded ? (
          <>
            {/* A sample has nothing to share or open in a store */}
            {isSample(currentTrack) ? null : (
              <div
                id="docked-player-more"
                className="docked-player_more"
                data-testid="docked-player-more"
                role="group"
                aria-label="More player controls"
              >
                {this.renderDockedMore(ctx)}
              </div>
            )}
            {/* Phones: the full panel shows below this, with a button to go back to the bar */}
            <button
              type="button"
              className="button docked-player_collapse"
              aria-label="Back to the player bar"
              onClick={() => this.setDockedExpanded(false)}
            >
              <FontAwesomeIcon icon="chevron-down" />
            </button>
          </>
        ) : null}
        <div className="docked-player_main">
          <div className="button-wrapper docked-player_row">
            {this.renderPlaybackButtons()}
            <div className="docked-player_info">
              <span className="docked-player_title">{this.renderTrackTitle()}</span>
              {currentTrack!.labels?.length ? (
                <div className="docked-player_labels">{this.renderLabelsDetail('On:')}</div>
              ) : null}
              {this.renderPlayingFrom()}
            </div>
          </div>
          {/* The panel's waveform block: between the track and the actions on wide screens; above them on narrower
              screens and phones */}
          {this.renderWaveform(ctx, {
            placement: 'bar',
            timeline: { waveform, totalDuration, startOffset, endPosition, shouldSkip, toPositionPercent },
            className: 'docked-player_waveform',
            testId: 'docked-player-waveform',
          })}
          {/* At the right edge, so the popup the chevron opens sits above it */}
          <div className="docked-player_end">
            {/* The panel's main actions as icons; hidden on phones, where the expanded panel has them */}
            {isSample(currentTrack) ? null : (
              <div className="preview_actions_wrapper docked-player_actions">
                {this.renderTrackActions(ctx, { popupAbove: true, include: 'buttons' })}
              </div>
            )}
            <button
              type="button"
              className="button button-playback docked-player_expand"
              aria-label={expanded ? 'Fewer player controls' : 'More player controls'}
              aria-expanded={expanded ? 'true' : 'false'}
              aria-controls="docked-player-more"
              onClick={() => this.setDockedExpanded(!expanded)}
            >
              <FontAwesomeIcon icon={expanded ? 'chevron-down' : 'chevron-up'} />
            </button>
          </div>
        </div>
      </section>
    )
  }

  render() {
    const currentTrack = this.props.currentTrack
    const mp3Preview = this.state.mp3Preview
    const waveform = this.state.waveform
    const previewDetails = this.getPreviewDetails()
    const shouldSkip = this.getShouldSkip()
    const { totalDuration, startOffset, endPosition, toPositionPercent } = getWaveformTimeline({
      previewDetails: currentTrack ? previewDetails : null,
      // A sample without a waveform rendered at upload has no stored duration: use the audio's own until the player
      // has generated the waveform
      trackDuration:
        (currentTrack?.duration as number | undefined) ??
        (isSample(currentTrack) ? this.state.mediaDurationMs : undefined),
      generatedWaveformDuration: this.state.totalDuration,
      shouldSkip,
    })

    const searchString = currentTrack
      ? encodeURIComponent(
          `${currentTrack.artists.map(R.prop('name')).join(' ')} ${currentTrack.title}${
            currentTrack.version ? ` ${currentTrack.version}` : ''
          }`,
        )
          .normalize('NFD')
          .replace(/\p{Diacritic}/gu, '')
      : ''

    const selectedCart = this.props.selectedCart
    const cartLink = new URL(`/carts/${selectedCart?.uuid}`, window.location.href).toString()
    const cartName = selectedCart?.name

    const artistsAndRemixers = R.uniq([currentTrack?.artists, currentTrack?.remixers].flat()) as TrackArtist[]
    const title = `${currentTrack?.title} ${currentTrack?.version ? `(${currentTrack?.version})` : ''}`

    const [shareLabel, shareContent, shareLink] =
      this.props.listState === 'carts' || this.props.mode === 'list'
        ? [
            'Copy cart link to clipboard',
            `Listen to "${namesToString(
              artistsAndRemixers,
            )} - ${title}" in "${cartName}" on Fomo Player: ${`${cartLink}#${
              (this.props.selectedCart?.tracks?.findIndex(({ id }) => id === currentTrack?.id) as number) + 1
            }`}`,
            serviceURL,
          ]
        : [
            'Copy store links to clipboard',
            `Listen to "${namesToString(artistsAndRemixers)} - ${title}" on\n${currentTrack?.stores
              .map((store) => `${store.name}: ${store.url || store.release?.url}`)
              .join('\n')}`,
            serviceURL,
          ]

    const previews =
      currentTrack?.previews?.filter(
        // TODO(types): `stores` holds store objects, not store codes, so this never matches and `previews` is always empty
        ({ store }) => store !== 'bandcamp' && (this.props.stores as unknown as string[]).includes(store),
      ) || []
    const spotifyAuthorization = this.state.authorizations?.find(R.propEq('Spotify' as string, 'store_name'))
    const fullTracks = currentTrack?.previews?.filter(
      ({ store }) =>
        // TODO(types): as above, `stores` holds objects, so this never matches either
        ['bandcamp', ...[spotifyAuthorization ? ['spotify'] : []]].includes(store) &&
        (this.props.stores as unknown as string[]).includes(store),
    )

    const trackId = currentTrack?.id
    const currentCartId = this.props.listState === 'carts' ? this.props.selectedCartId : this.props.defaultCartId
    const inCurrentCart = this.props.inCurrentCart
    const inDefaultCart = this.props.inDefaultCart
    const inCart = this.props.listState === 'carts' ? inCurrentCart : inDefaultCart
    const processingCart = this.props.processingCart
    const removeLabel = this.props.listState === 'carts' ? 'Remove from cart' : 'Remove from default cart'
    const addLabel = this.props.listState === 'carts' ? 'Add to cart' : 'Add to default cart'

    const onCartFilterChange = this.onCartFilterChange.bind(this)
    const onClearCartFilter = this.onClearCartFilter.bind(this)
    const cartFilter = this.state.cartFilter

    const storeSlugs = this.props.stores.map(({ storeName }) => storeName.toLowerCase())
    const currentTrackStores = currentTrack?.stores.filter(({ code }) => storeSlugs.includes(code))
    // The one audio element of the app's player, inside the panel's waveform block (hidden when docked)
    const audioElement = (
      <audio
        ref={this.playerRef}
        onEnded={async () => {
          try {
            navigator.mediaSession.playbackState = 'paused'
            this.setState({ playing: false })
            await this.props.onNext()
          } catch (e) {
            console.error(e)
          }
        }}
        onPlay={async () => {
          this.props.onPlaybackStarted?.(currentTrack)
          await this.props.markHeard(currentTrack!.id)
        }}
        onPlaying={() => {
          if (!shouldSkip && this.state.position === 0) {
            this.play()
          }
        }}
        onLoadedMetadata={({ currentTarget }) => {
          if (isSample(currentTrack) && Number.isFinite(currentTarget.duration)) {
            this.setState({ mediaDurationMs: currentTarget.duration * 1000 })
          }
        }}
        onCanPlayThrough={() => {
          if (this._pendingSeek !== null) {
            const seekTo = this._pendingSeek
            this._pendingSeek = null
            this.getPlayer().currentTime = seekTo
            this.setState({ position: seekTo * 1000 })
            this.play()
            return
          }
          if (shouldSkip && this.state.position === 0) {
            this.setState({
              position: previewDetails!.start_ms!,
            })
            this.getPlayer().currentTime = (previewDetails!.start_ms! - mp3Preview!.start_ms!) / 1000
          }
          this.play()
        }}
        onPause={() => this.setPlaying(false)}
        onTimeUpdate={({ currentTarget }) => {
          const { currentTime } = currentTarget
          this.setState({ position: currentTime * 1000 })
          try {
            mp3Preview!.length_ms &&
              currentTime &&
              currentTime < mp3Preview!.length_ms / 1000 &&
              navigator.mediaSession.setPositionState({
                duration: mp3Preview!.length_ms / 1000,
                playbackRate: 1,
                position: currentTime,
              })
            if (this.getShouldSkip() && currentTime * 1000 > previewDetails!.end_ms!) {
              this.props.onNext()
            }
          } catch (e) {
            console.error(e, currentTime, mp3Preview!.length_ms)
          }
        }}
        onError={async (e) => {
          console.error('Audio error', e)
          // Bandcamp stream URLs are stored and eventually stop working: ask for a fresh one, once per track.
          const { mp3Preview: failedPreview, streamRefreshed } = this.state
          if (failedPreview?.store === 'bandcamp' && !streamRefreshed) {
            this.setState({ streamRefreshed: true })
            try {
              const url = await this.fetchPreviewUrl(failedPreview, { refresh: true })
              if (this.state.mp3Preview === failedPreview && url) {
                this.setState({ previewUrl: url })
                return
              }
            } catch (refreshError) {
              console.error('Refreshing the stream URL failed', refreshError)
            }
          }
          requestWithCredentials({
            url: '/log/error',
            method: 'POST',
            body: { message: 'Audio playback error', error: e.toString() },
          }).catch(() => {})
          // Clearing the source while switching previews can fire an error too
          if (!this.state.previewUrl || !failedPreview || !currentTrack) return
          this.failedPreviewIds.add(failedPreview.id)
          await this.playFirstWorkingPreview(currentTrack)
        }}
        controlsList="nodownload"
        src={this.state.previewUrl}
      />
    )
    const ctx: PreviewCtx = {
      currentTrack,
      previews,
      fullTracks,
      processingCart,
      inCart,
      removeLabel,
      addLabel,
      trackId,
      currentCartId,
      cartFilter,
      onCartFilterChange,
      onClearCartFilter,
      shareLabel,
      shareContent,
      shareLink,
      currentTrackStores,
      searchString,
    }
    return (
      <div
        className={`preview${this.props.docked ? ' preview--docked' : ''}${
          this.props.docked && this.state.dockedExpanded ? ' preview--docked-expanded' : ''
        }`}
        style={{ borderBottom: '1px solid black' }}
        ref={(element) => {
          this.previewElement = element
        }}
      >
        {this.props.docked && currentTrack
          ? this.renderDockedBar({
              waveform,
              totalDuration,
              startOffset,
              endPosition,
              shouldSkip,
              toPositionPercent,
              ctx,
            })
          : null}
        <div className="preview_details_wrapper">
          {currentTrack ? (
            <>
              <div style={{ marginTop: '0' }} className="preview_title">
                {this.renderTrackTitle()}
              </div>
              {this.renderPlayingFrom()}
              <div style={{ display: 'flex', gap: 8, flex: 1 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', gap: 16 }}>
                    <div style={{ fontSize: '75%' }}>
                      {this.renderLabelsDetail()}
                      <br />
                      <span className="preview_label">Released:</span>{' '}
                      <span className="preview_detail" style={{ whiteSpace: 'nowrap' }}>
                        {currentTrack.released}
                      </span>
                      <br />
                      <span className="preview_label">Published:</span>{' '}
                      <span className="preview_detail" style={{ whiteSpace: 'nowrap' }}>
                        {currentTrack.published}
                      </span>
                      <br />
                      <span className="preview_label">Releases:</span>{' '}
                      <span className="preview_detail">
                        {!currentTrack.releases?.length
                          ? null
                          : followableNameLinks(
                              currentTrack.releases,
                              [] as unknown as FollowsLike,
                              'release',
                              ', ',
                              ' & ',
                              this.props.onAddEntityToSearch,
                            )}
                      </span>
                    </div>
                    <div style={{ fontSize: '75%' }}>
                      <span className="preview_label">Genre:</span>{' '}
                      <span className="preview_detail">
                        {currentTrack.genres?.map(R.prop('name')).filter(R.identity).join(', ') || '-'}
                      </span>
                      <br />
                      <span className="preview_label">BPM:</span>{' '}
                      <span className="preview_detail">
                        {(currentTrackStores!.map(R.prop('bpm')).filter(R.identity) as number[])
                          .map(Math.round)
                          .join(', ') || '-'}
                      </span>
                      <br />
                      <span className="preview_label">Key:</span>{' '}
                      <span className="preview_detail">
                        {/* TODO(types): keys have no `id` (they are `{ system, key }`), so every key lands in one group */}
                        {currentTrack.keys?.length
                          ? Object.entries(
                              R.groupBy(R.prop('id') as unknown as (key: TrackKey) => string, currentTrack.keys),
                            )
                              .map(([_id, keys]) => keys!.map(R.prop('key')).join('/'))
                              .join(', ')
                          : '-'}
                      </span>
                      <br />
                      <span className="preview_label">Duration:</span>{' '}
                      <span className="preview_detail">{formatDuration(currentTrack.duration)}</span>
                    </div>
                  </div>
                </div>
              </div>
              {this.renderStoreLinks(ctx)}
            </>
          ) : (
            <div>&nbsp;</div>
          )}
        </div>
        <div className="player-collection-wrapper noselect" style={{ flex: 1, display: 'flex' }}>
          <div className="preview-player">
            {this.renderWaveform(ctx, {
              placement: 'panel',
              timeline: { waveform, totalDuration, startOffset, endPosition, shouldSkip, toPositionPercent },
              children: audioElement,
            })}
            <div className="button-wrapper">
              {this.renderPlaybackButtons()}
              <div
                className={`preview_actions_wrapper preview_actions_wrapper--panel ${
                  this.props.reviewControls ? 'preview_actions_wrapper--review' : ''
                }`}
                style={{ display: isSample(currentTrack) ? 'none' : undefined }}
              >
                {this.renderTrackActions(ctx, { popupAbove: false })}
              </div>
            </div>
            {this.props.newTracks !== null && this.props.totalTracks !== null ? (
              <Collection newTracks={this.props.newTracks} totalTracks={this.props.totalTracks} />
            ) : null}
          </div>
          <Progress
            className="volume-slider"
            percent={this.state.volume}
            barColor={colors.brandPrimary}
            bgColor="transparent"
            style={{ padding: '0 8px', boxSizing: 'border-box' }}
            vertical={false}
            onClick={(e) => {
              debugger
              this.setVolume(1 - (e.clientY - e.currentTarget.getBoundingClientRect().y) / e.currentTarget.clientHeight)
            }}
          />
        </div>
      </div>
    )
  }

  async onPreviewStoreClicked(id: number | string) {
    this.setState({ loading: true })
    try {
      const preview = this.props.currentTrack!.previews.find(R.propEq(id, 'id'))!

      await this.updateTrack(this.props.currentTrack!, preview)
      this.setState({ mp3Preview: preview, position: 0, loading: false })
    } catch (e) {
      console.error(e)
      this.setState({ loading: false })
    }
  }
}

export default Preview
