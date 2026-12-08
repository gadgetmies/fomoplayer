import './Track.css'
import React, { Component } from 'react'
import * as R from 'ramda'

import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import PillButton from './PillButton'
import StoreIcon from './StoreIcon'
import scoreWeights from './scoreWeights'
import { followableNameLinks, namesToString } from './trackFunctions'
import { audioDistanceTitle, formatAudioDistance } from './audioDistance'
import { Link } from 'react-router-dom'
import Popup from './Popup'
import { GroupDot } from './CartSearchControls'
import { CartDropDownButton } from './CartDropDownButton'
import ReviewButtons from './ReviewButtons'
import type { ReviewState } from './cartReview'
import type { EntityClickHandler, FollowsLike } from './trackFunctions'
import type {
  Cart,
  ScoreDetailEntry,
  ScoreDetails,
  StoreDetails,
  TrackArtist,
  TrackGenre,
  TrackKey,
  TrackLabel,
  TrackRelease,
  TrackStore,
} from 'fomoplayer_shared/types'

const isNumber = (value: unknown): value is number => typeof value === 'number' && !Number.isNaN(value)

// Swipe-right-to-mark-heard gesture tuning (mobile / touch devices).
const SWIPE_HEARD_THRESHOLD = 90 // px the row must travel right before a release marks it heard
const SWIPE_HEARD_MAX = 140 // px the row is allowed to travel (resistance cap)
const SWIPE_DIRECTION_LOCK = 8 // px of movement before we commit to horizontal vs. vertical
const SWIPE_TAP_SLOP = 10 // px of horizontal travel beyond which a following click is suppressed
// In a cart under review a swipe toward the state the track already has stops here, short of the threshold, with room
// to say so.
const SWIPE_REVIEW_STOP_SHORT = SWIPE_HEARD_THRESHOLD - 10

// Only offer the swipe gesture on touch / coarse-pointer devices. On a desktop
// with a mouse the dedicated "Mark heard" controls are visible instead, so the
// gesture would only get in the way.
const supportsTouchGestures = () => {
  if (typeof window === 'undefined') return false
  if (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0) return true
  if (typeof window.matchMedia === 'function') {
    try {
      return window.matchMedia('(pointer: coarse)').matches
    } catch (_e) {
      /* matchMedia can throw on malformed queries in old engines */
    }
  }
  return typeof window !== 'undefined' && 'ontouchstart' in window
}

// The review controls of a row in a cart under review.
export interface TrackReview {
  state: ReviewState
  // The All tab dims the decided tracks, so the ones still to review stand out.
  dimDecided: boolean
  onDecide: (state: ReviewState) => void
  onSwipeDecide: (state: ReviewState) => void
}

// The fit of a track of a cart similarity search.
export interface TrackCartSearch {
  group: number
  fit: number
  closerThan: number
  similarity: number
  nextGroup: number | null | undefined
  nextFit: number
}

export interface TrackProps {
  mode?: string
  listState: string
  cartUuid?: string
  review?: TrackReview
  carts: Cart[]
  cartFilter: string
  defaultCartId?: number
  selectedCartId?: number
  selectedCartIsPurchased?: boolean
  id: number
  index?: number
  title: string
  artists: TrackArtist[]
  mix?: unknown
  remixers: TrackArtist[]
  labels: TrackLabel[]
  released?: string | null
  releases?: TrackRelease[]
  published?: string | null
  added?: string
  // Shown in the Arrived column of the notifications list.
  arrived?: string
  keys: TrackKey[]
  bpms: (number | null)[]
  genres: TrackGenre[]
  score?: number
  scoreDetails?: Partial<ScoreDetails>
  similarity?: number
  cartSearch?: TrackCartSearch
  cartSearchGroups?: { name?: string; size?: number }[]
  onCartSearchMiss?: () => void
  trackStores: TrackStore[]
  stores: StoreDetails[]
  // TODO(types): no caller passes `inCart`; componentDidUpdate compares it, so that comparison is always equal.
  inCart?: boolean
  selected?: boolean
  playing?: boolean
  playbackFailed?: boolean
  version?: string | null
  heard?: string | null
  enabledStores?: string[]
  enabledStoreSearch?: string[]
  selectedCart?: Cart
  inDefaultCart?: boolean
  inCurrentCart?: boolean
  inCarts: Pick<Cart, 'id'>[]
  popupAbove?: boolean
  processingCart?: boolean
  processingTrack?: number | string | null
  follows?: FollowsLike
  noPreviews?: boolean
  // Why the track is listed (Notifications).
  why?: React.ReactNode
  onClick: () => void
  onDoubleClick: () => void
  onTouchTap?: () => void
  onAddToCart?: unknown
  onCreateCart?: unknown
  onUpdateCarts?: unknown
  onRemoveFromCart?: unknown
  onFollowClicked?: () => void
  onIgnoreClicked?: () => void
  onIgnoreArtistsByLabels?: () => void
  onCartButtonClick: (trackId: number | string, cartId: number, inCart: boolean) => unknown
  onCreateCartClick: (name: string) => Promise<Cart | undefined>
  onMarkPurchasedButtonClick: (trackId: number) => unknown
  onCartFilterChange: (filter: string) => void
  onClearCartFilter?: () => void
  onMarkHeardButtonClick: (trackId: number) => unknown
  onToggleHeard?: (trackId: number, heard: boolean) => unknown
  onAddEntityToSearch?: EntityClickHandler
}

interface TrackState {
  cartButtonDisabled: boolean
  ignoreArtistsByLabelsDisabled: boolean
  heardHover: boolean
  heard?: string | null
  processingCart: boolean
  newCartName: string
  swipeOffset: number
  swiping: boolean
}

class Track extends Component<TrackProps, TrackState> {
  swipeStartX: number | null
  swipeStartY: number | null
  swipeDirection: 'horizontal' | 'vertical' | null
  swiped: boolean

  constructor(props: TrackProps) {
    super(props)
    this.state = {
      cartButtonDisabled: false,
      ignoreArtistsByLabelsDisabled: false,
      heardHover: false,
      heard: props.heard,
      processingCart: false,
      newCartName: '',
      swipeOffset: 0,
      swiping: false,
    }
    this.swipeStartX = null
    this.swipeStartY = null
    this.swipeDirection = null
    this.swiped = false
    this.handleSwipeTouchStart = this.handleSwipeTouchStart.bind(this)
    this.handleSwipeTouchMove = this.handleSwipeTouchMove.bind(this)
    this.handleSwipeTouchEnd = this.handleSwipeTouchEnd.bind(this)
    this.handleSwipeTouchCancel = this.handleSwipeTouchCancel.bind(this)
  }

  // The right-swipe toggles a track's heard state, so it is offered on the
  // listening lists (new / recent / heard) in app mode on touch devices.
  isSwipeToToggleHeardEnabled() {
    return (
      supportsTouchGestures() && this.props.mode === 'app' && ['new', 'recent', 'heard'].includes(this.props.listState)
    )
  }

  // In a cart under review the swipe decides instead: right accepts, left rejects.
  isSwipeToReviewEnabled() {
    return supportsTouchGestures() && this.props.mode === 'app' && Boolean(this.props.review)
  }

  isSwipeEnabled() {
    return this.isSwipeToReviewEnabled() || this.isSwipeToToggleHeardEnabled()
  }

  handleSwipeTouchStart(event: React.TouchEvent) {
    if (!this.isSwipeEnabled()) return
    const touch = event.touches[0]
    if (!touch) return
    this.swipeStartX = touch.clientX
    this.swipeStartY = touch.clientY
    this.swipeDirection = null
    this.swiped = false
    if (this.state.swipeOffset !== 0 || this.state.swiping) {
      this.setState({ swipeOffset: 0, swiping: false })
    }
  }

  handleSwipeTouchMove(event: React.TouchEvent) {
    if (this.swipeStartX === null) return
    const touch = event.touches[0]
    if (!touch) return
    const deltaX = touch.clientX - this.swipeStartX
    const deltaY = touch.clientY - this.swipeStartY!

    if (this.swipeDirection === null) {
      if (Math.abs(deltaX) < SWIPE_DIRECTION_LOCK && Math.abs(deltaY) < SWIPE_DIRECTION_LOCK) return
      // Lock to whichever axis dominates so vertical scrolling still works.
      this.swipeDirection = Math.abs(deltaX) > Math.abs(deltaY) ? 'horizontal' : 'vertical'
      if (this.swipeDirection === 'horizontal') {
        this.setState({ swiping: true })
      }
    }

    if (this.swipeDirection !== 'horizontal') return

    // Keep the row's pull-to-refresh / scroll handlers on the table body from
    // also reacting to this horizontal gesture.
    event.stopPropagation()

    const offset = this.props.review ? this.reviewSwipeOffset(deltaX) : Math.max(0, Math.min(SWIPE_HEARD_MAX, deltaX))
    if (Math.abs(offset) > SWIPE_TAP_SLOP) this.swiped = true
    if (offset !== this.state.swipeOffset) {
      this.setState({ swipeOffset: offset })
    }
  }

  // How far the row follows a review swipe: either way, but short of the threshold toward the track's current state.
  reviewSwipeOffset(deltaX: number) {
    const state = this.props.review!.state
    const max = state === 'accepted' ? SWIPE_REVIEW_STOP_SHORT : SWIPE_HEARD_MAX
    const min = state === 'rejected' ? -SWIPE_REVIEW_STOP_SHORT : -SWIPE_HEARD_MAX
    return Math.max(min, Math.min(max, deltaX))
  }

  // The browser took the touch over (a scroll, a system gesture): a review swipe slides back and decides nothing.
  handleSwipeTouchCancel(event: React.TouchEvent) {
    if (!this.props.review) return this.handleSwipeTouchEnd(event)
    this.swipeStartX = null
    this.swipeStartY = null
    this.swipeDirection = null
    if (this.state.swipeOffset !== 0 || this.state.swiping) this.setState({ swipeOffset: 0, swiping: false })
  }

  handleSwipeTouchEnd(_event?: React.TouchEvent) {
    if (this.swipeStartX === null) return
    const offset = this.state.swipeOffset
    const horizontal = this.swipeDirection === 'horizontal'
    if (this.props.review) {
      this.swipeStartX = null
      this.swipeStartY = null
      this.swipeDirection = null
      if (offset !== 0 || this.state.swiping) this.setState({ swipeOffset: 0, swiping: false })
      if (horizontal && Math.abs(offset) >= SWIPE_HEARD_THRESHOLD) {
        this.props.review.onSwipeDecide(offset > 0 ? 'accepted' : 'rejected')
      }
      return
    }
    const triggered = horizontal && offset >= SWIPE_HEARD_THRESHOLD
    this.swipeStartX = null
    this.swipeStartY = null
    this.swipeDirection = null
    if (this.state.swipeOffset !== 0 || this.state.swiping) {
      this.setState({ swipeOffset: 0, swiping: false })
    }
    // Let the event keep bubbling so the table body's pull-to-refresh handler
    // can reset its own touch state; only the heard toggle is ours.
    if (triggered) {
      this.props.onToggleHeard!(this.props.id, !this.props.heard)
    }
  }

  componentDidMount() {
    // TODO: this scrolls the preview player out of view
    // if (this.props.playing)
    // this.refs['row'].scrollIntoView()
  }

  componentDidUpdate(prevProps: TrackProps) {
    if (!R.equals(prevProps.inCart, this.props.inCart)) {
      this.setState({ cartButtonDisabled: false })
    }
  }

  setHeardHover(toState: boolean) {
    return this.setState({ heardHover: toState })
  }

  getStoreTrackByStoreCode(code: string) {
    return this.props.trackStores.find(R.propEq(code, 'code'))
  }

  render() {
    const searchString = encodeURIComponent(
      `${this.props.artists.map(R.prop('name')).join(' ')} ${this.props.title}${
        this.props.version ? ` ${this.props.version}` : ''
      }`,
    )
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')

    const title = `${this.props.title} ${this.props.version ? `(${this.props.version})` : ''}`
    const artistsAndRemixers = R.uniq(this.props.artists.concat(this.props.remixers))
    const trackId = this.props.id
    const currentCartId = this.props.listState === 'carts' ? this.props.selectedCartId : this.props.defaultCartId
    const inCurrentCart = this.props.inCurrentCart
    const inDefaultCart = this.props.inDefaultCart
    const inCart = this.props.listState === 'carts' ? inCurrentCart : inDefaultCart
    const processingCart = this.props.processingCart
    const processingTrack = this.props.processingTrack
    const removeLabel = this.props.listState === 'carts' ? 'Remove from cart' : 'Remove from default cart'
    const addLabel = this.props.listState === 'carts' ? 'Add to cart' : 'Add to default cart'
    const noPreviews = this.props.noPreviews
    const scoreDetails = this.props.scoreDetails || {}

    const actions = this.props.stores
      ?.map(({ storeName, searchUrl }) => {
        if (
          this.props.mode === 'app' &&
          this.props.listState === 'carts' &&
          !this.props.enabledStores?.includes(storeName)
        )
          return null
        const trackStore = this.props.trackStores.find(R.propEq(storeName, 'name'))
        return trackStore
          ? (this.props.listState !== 'carts' ||
              this.props.mode !== 'app' ||
              this.props.enabledStores?.includes(storeName)) && (
              <a
                onClick={(e) => {
                  e.stopPropagation()
                }}
                href={trackStore.url || trackStore.release.url || undefined}
                title={`Open in ${trackStore.name}`}
                key={trackStore.name}
                className="pill pill-link pill-link-collapse table-cell-button"
                target="_blank"
                rel="noopener noreferrer"
              >
                <StoreIcon code={trackStore.code} />
                <span className={'pill-link-text'}>{trackStore.name}</span>
                <FontAwesomeIcon icon="external-link-alt" />
              </a>
            )
          : (this.props.listState !== 'carts' || this.props.enabledStoreSearch?.includes(storeName)) && (
              <a
                onClick={(e) => e.stopPropagation()}
                className="pill pill-link pill-link-collapse table-cell-button"
                href={`${searchUrl}${searchString}`}
                title={`Search from ${storeName}`}
                target="_blank"
                rel="noopener noreferrer"
                key={storeName}
              >
                <StoreIcon code={storeName.toLowerCase()} />
                <span className={'pill-link-text'}>{storeName}</span>
                <FontAwesomeIcon icon={'search'} />
              </a>
            )
      })
      ?.filter((i) => i)

    const cartFilter = this.props.cartFilter

    const playbackFailedIcon = (
      <FontAwesomeIcon
        icon="triangle-exclamation"
        className="track-playback-failed-icon"
        title="None of this track's previews could be played"
        data-testid="track-playback-failed"
      />
    )
    const noPreviewsTexts = (
      <>
        <p>There are no previews available for this track.</p>
        <p>You can open the track or search for it using the store links on the right.</p>
      </>
    )
    const [_, heardDate, heardTime] = (
      !this.props.heard ? [] : new Date(Date.parse(this.props.heard)).toISOString().match(/(.*)T(.*):/)
    ) as string[]
    const review = this.props.review
    const swipeEnabled = this.isSwipeEnabled()
    const { swipeOffset, swiping } = this.state
    const swipeDistance = Math.abs(swipeOffset)
    const swipeLeft = swipeOffset < 0
    const swipePastThreshold = swipeDistance >= SWIPE_HEARD_THRESHOLD
    const swipeMarksUnheard = !review && !!this.props.heard
    const swipeActionVerb = review ? (swipeLeft ? 'reject' : 'accept') : swipeMarksUnheard ? 'unheard' : 'heard'
    // Fixed two-line label: "Mark / heard" below the threshold, "Release to /
    // mark heard" above it (and the unheard equivalents). Review: "Swipe to /
    // accept", then "Release to / accept" (or reject).
    // Toward the state the track already has the swipe stops short: "Already / accepted".
    const swipeAlready = review && review.state === (swipeLeft ? 'rejected' : 'accepted') && swipeOffset !== 0
    const swipeLine1 = swipeAlready ? 'Already' : swipePastThreshold ? 'Release to' : review ? 'Swipe to' : 'Mark'
    const swipeLine2 = swipeAlready
      ? review.state
      : review
        ? swipeActionVerb
        : swipePastThreshold
          ? `mark ${swipeActionVerb}`
          : swipeActionVerb
    // While swiping we follow the finger (no transition); on release we animate
    // the row sliding back. The reveal panel below animates in lock-step so the
    // strip it fills always tracks the row's slide (no off-colour gap appears).
    const swipeTransition = swiping ? 'none' : 'transform 200ms ease, width 200ms ease'
    return (
      <tr
        ref={'row'}
        data-track-id={this.props.id}
        style={{
          display: 'flex',
          width: '100%',
          position: 'relative',
          transform: swipeOffset ? `translateX(${swipeOffset}px)` : undefined,
          transition: swiping ? 'none' : 'transform 200ms ease',
        }}
        onClick={() => {
          // A swipe ends with the same tap target as a click; don't also play.
          if (this.swiped) {
            this.swiped = false
            return
          }
          this.props.onClick()
        }}
        onDoubleClick={() => {
          this.props.onDoubleClick()
        }}
        onTouchStart={swipeEnabled ? this.handleSwipeTouchStart : undefined}
        onTouchMove={swipeEnabled ? this.handleSwipeTouchMove : undefined}
        onTouchEnd={swipeEnabled ? this.handleSwipeTouchEnd : undefined}
        onTouchCancel={swipeEnabled ? this.handleSwipeTouchCancel : undefined}
        className={`track ${this.props.selected ? 'selected' : ''} ${this.props.playing ? 'playing' : ''} ${noPreviews ? 'track__no-previews' : ''} ${this.props.playbackFailed ? 'track__playback-failed' : ''} ${this.props.cartSearch ? 'cart-search-track' : ''} ${review ? 'track--review' : ''} ${review?.dimDecided && review.state === 'accepted' ? 'track__accepted' : ''} ${review?.dimDecided && review.state === 'rejected' ? 'track__rejected' : ''}`}
        data-review-state={review ? review.state || 'to-review' : undefined}
      >
        {swipeEnabled && (
          <td
            className={`swipe-heard-reveal ${review ? 'swipe-heard-reveal__review' : ''} ${swipeLeft ? 'swipe-heard-reveal__right' : ''}`}
            aria-hidden="true"
            data-testid="swipe-reveal"
            style={{ width: swipeDistance, transform: `translateX(${-swipeOffset}px)`, transition: swipeTransition }}
          >
            <div
              className={
                `swipe-heard-indicator ` +
                `${swipeMarksUnheard ? 'swipe-heard-indicator__unheard' : ''} ` +
                `${swipePastThreshold ? 'swipe-heard-indicator__armed' : ''}`
              }
            >
              <span className="swipe-heard-indicator-line">{swipeLine1}</span>
              <span className="swipe-heard-indicator-line">{swipeLine2}</span>
            </div>
          </td>
        )}
        {this.props.mode === 'app' ? (
          <td className={`new-cell tracks-cell ${this.props.playbackFailed ? 'new-cell__playback-failed' : ''}`}>
            <button
              className="button track-mark-heard-button"
              onClick={(e) => {
                this.props.onMarkHeardButtonClick(this.props.id)
                e.stopPropagation()
              }}
              onMouseEnter={() => this.setHeardHover(true)}
              onMouseLeave={() => this.setHeardHover(false)}
            >
              {this.props.playbackFailed && !this.state.heardHover ? (
                playbackFailedIcon
              ) : this.props.noPreviews ? (
                <Popup
                  anchor={
                    this.state.heardHover && !this.props.heard ? (
                      <FontAwesomeIcon icon="times-circle" />
                    ) : (
                      <FontAwesomeIcon icon="circle-exclamation" />
                    )
                  }
                  popupAbove={this.props.popupAbove}
                  popupClassName={'popup_content-right'}
                >
                  <div
                    style={{
                      padding: 8,
                      minWidth: 200,
                      boxSizing: 'border-box',
                      lineHeight: 'normal',
                      textAlign: 'left',
                    }}
                  >
                    {noPreviewsTexts}
                    {!this.props.heard && (
                      <>
                        <p>Click the cross to mark the track heard.</p>
                      </>
                    )}
                  </div>
                </Popup>
              ) : this.state.heardHover ? (
                <FontAwesomeIcon icon="times-circle" />
              ) : !!this.props.heard ? null : (
                <FontAwesomeIcon icon="circle" />
              )}
            </button>
            {this.props.playbackFailed ? (
              <div className={'track-playback-failed-indicator'}>{playbackFailedIcon}</div>
            ) : !!this.props.heard || swipeOffset !== 0 ? null : (
              <div className={'track-new-indicator'} />
            )}
          </td>
        ) : this.props.playbackFailed ? (
          <td className={'new-cell tracks-cell new-cell__playback-failed'}>
            <div className={'track-playback-failed-indicator track-playback-failed-indicator__always'}>
              {playbackFailedIcon}
            </div>
          </td>
        ) : null}
        <td className={'track-details tracks-cell'}>
          <div className={'track-details-left track-details-content'}>
            <div className={'artist-cell track-table-cell'} title={namesToString(artistsAndRemixers)}>
              {followableNameLinks(
                artistsAndRemixers,
                this.props.follows,
                'artist',
                ', ',
                ' & ',
                this.props.onAddEntityToSearch,
              )}
            </div>
            <div className={'title-cell track-table-cell'} title={title}>
              {title}
            </div>
            <div
              className={`label-cell track-table-cell ${this.props.labels ? '' : 'empty-cell'}`}
              title={namesToString(this.props.labels, ' / ')}
            >
              {followableNameLinks(
                this.props.labels,
                this.props.follows,
                'label',
                ' / ',
                ' / ',
                this.props.onAddEntityToSearch,
              )}
            </div>
          </div>
          <div className={'track-details-center track-details-content'}>
            {this.props.listState === 'recent' && (
              <div className={`added-cell track-table-cell ${this.props.added ? '' : 'empty-cell'}`}>
                {this.props.added}
              </div>
            )}
            {this.props.listState === 'notifications' && (
              <div className={`arrived-cell track-table-cell ${this.props.arrived ? '' : 'empty-cell'}`}>
                {this.props.arrived}
              </div>
            )}
            {this.props.listState === 'notifications' ? null : this.props.listState === 'heard' ? (
              <div className={`heard-cell track-table-cell ${this.props.heard ? '' : 'empty-cell'}`}>
                {heardDate} {heardTime}
              </div>
            ) : (
              this.props.listState !== 'recent' && (
                <div className={`released-cell track-table-cell ${this.props.released ? '' : 'empty-cell'}`}>
                  {this.props.released}
                </div>
              )
            )}
          </div>
          <div className={'track-details-right track-details-content'}>
            <div className={'genre-cell track-table-cell'}>
              {!this.props.genres?.length ? (
                '-'
              ) : (
                <ul className="comma-list">
                  {this.props.genres.map(({ name, id }) => (
                    <li key={id}>{name}</li>
                  ))}
                </ul>
              )}
            </div>
            <div className={'bpm-cell track-table-cell'}>
              {this.props.bpms.length === 0 ? (
                '-'
              ) : (
                <ul className="comma-list">
                  {(this.props.bpms.filter(R.identity) as number[]).map((bpm) => (
                    <li key={bpm}>{Math.round(bpm)}</li>
                  ))}
                </ul>
              )}
            </div>
            <div className={'key-cell track-table-cell'}>
              {this.props.keys.length === 0 ? (
                '-'
              ) : (
                <ul className="comma-list">
                  {this.props.keys.filter(R.propEq('open-key', 'system')).map(({ key }) => (
                    <li key={key}>{key}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </td>
        {/* Why the track is listed (Notifications): its own column on wide screens, a line in the details on mobile */}
        {this.props.why && (
          <td className={'why-cell why-cell--column tracks-cell'}>
            <div className={'track-table-cell'}>{this.props.why}</div>
          </td>
        )}
        {review && (
          <td className={'review-cell review-cell--column tracks-cell'}>
            <ReviewButtons state={review.state} onDecide={review.onDecide} />
          </td>
        )}
        {this.props.mode === 'app' ? (
          <td className={'follow-ignore-cart-cell tracks-cell'}>
            <div
              className={`${this.props.similarity !== undefined || this.props.cartSearch ? 'similarity-cell' : 'score-cell'} track-table-cell ${this.props.cartSearch ? 'cart-search-fit-cell' : ''}`}
              // The Fit pill keeps the cell's bottom padding so it is centred like the buttons in the other cells.
              style={{
                overflow: 'visible',
                paddingRight: this.props.cartSearch ? 0 : 5,
                paddingBottom: this.props.cartSearch ? undefined : 0,
              }}
            >
              {this.props.cartSearch && this.renderFitPill()}
              {!this.props.cartSearch && this.props.similarity !== undefined && (
                <PillButton
                  className={'table-cell-button'}
                  style={{ display: 'flex', paddingBottom: 7, justifyContent: 'center' }}
                  title={audioDistanceTitle}
                >
                  {formatAudioDistance(this.props.similarity)}
                </PillButton>
              )}
              {this.props.listState === 'new' && (
                <Popup
                  anchor={
                    <PillButton
                      className={'table-cell-button'}
                      style={{ display: 'flex', paddingBottom: 7, justifyContent: 'center' }}
                    >
                      {scoreDetails.artists_starred || scoreDetails.label_starred
                        ? '★'
                        : isNumber(this.props.score)
                          ? Math.round(this.props.score)
                          : '-'}
                    </PillButton>
                  }
                  popupClassName={`score-popup_content`}
                  popupAbove={this.props.popupAbove}
                >
                  <div style={{ padding: 8, paddingBottom: 0, width: '100%', boxSizing: 'border-box' }}>
                    <table className={'score-table'}>
                      <thead>
                        <tr>
                          <th>Property</th>
                          <th>Value</th>
                          <th>Weight</th>
                          <th>Score</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(
                          Object.entries(R.omit(['artists_starred', 'label_starred'], scoreDetails) || {}) as [
                            string,
                            ScoreDetailEntry,
                          ][]
                        ).map(([key, value]) => (
                          <tr key={key}>
                            <td>{scoreWeights[key]?.label}</td>
                            <td>{value.score}</td>
                            <td>{value.weight}</td>
                            <td>{Math.round(value.score! * value.weight! * 100) / 100}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <hr className={'popup-divider'} />
                    <Link to={'/settings/sorting'} style={{ width: '100%', display: 'block', textAlign: 'center' }}>
                      Adjust weights in settings
                    </Link>
                  </div>
                </Popup>
              )}
            </div>
            {noPreviews && (
              <div className={'cart-cell track-table-cell preview-missing-actions'} style={{ overflow: 'visible' }}>
                <Popup
                  popupAbove={this.props.popupAbove}
                  anchor={
                    <PillButton>
                      <FontAwesomeIcon icon={'exclamation-circle'} />
                      No previews
                    </PillButton>
                  }
                >
                  <div
                    style={{
                      padding: '8px 8px 32px 8px',
                      boxSizing: 'border-box',
                      lineHeight: 'normal',
                      minWidth: 200,
                    }}
                  >
                    {noPreviewsTexts}{' '}
                    {!this.props.heard && this.props.listState === 'new' && (
                      <p>Click the Mark heard button to remove the track from the list.</p>
                    )}
                  </div>
                </Popup>
              </div>
            )}
            {review && (
              <div className={'review-cell-inline'}>
                <ReviewButtons state={review.state} onDecide={review.onDecide} compact />
              </div>
            )}
            <div
              className={'cart-cell track-table-cell'}
              style={{ overflow: 'visible', display: 'flex', alignItems: 'center' }}
            >
              <span className={'table-cell-button-row'} style={{ width: '100%' }}>
                <CartDropDownButton
                  {...{
                    processingTrack: processingTrack === trackId,
                    processingCart,
                    inCart,
                    removeLabel,
                    addLabel,
                    trackId,
                    currentCartId,
                    cartFilter,
                  }}
                  carts={this.props.carts}
                  inCarts={this.props.inCarts}
                  selectedCartIsPurchased={this.props.selectedCartIsPurchased}
                  buttonClassName="table-cell-button"
                  popupAbove={this.props.popupAbove}
                  onCartFilterChange={this.props.onCartFilterChange}
                  onClearCartFilter={this.props.onClearCartFilter}
                  onCartButtonClick={this.props.onCartButtonClick}
                  onMarkPurchasedButtonClick={this.props.onMarkPurchasedButtonClick}
                  onCreateCartClick={this.props.onCreateCartClick}
                />
              </span>
            </div>
            <div
              className={'cart-cell track-table-cell preview-missing-actions track-mark-heard-action'}
              style={{ overflow: 'visible' }}
            >
              <button
                disabled={Boolean(this.props.heard)}
                className={'button button-push_button button-push_button-small button-push_button-primary'}
                onClick={(e) => {
                  this.props.onMarkHeardButtonClick(this.props.id)
                  e.stopPropagation()
                }}
              >
                Mark as heard
              </button>
            </div>
          </td>
        ) : null}
        <td className={'open-share-cell tracks-cell'}>
          <div className={'open-cell track-table-cell'} style={{ overflow: 'visible' }}>
            {/* On mobile the Why column (Notifications) moves here, above the store links */}
            {this.props.why && <div className={'why-cell why-cell--inline'}>{this.props.why}</div>}
            {this.props.cartSearch ? (
              <span className={'table-cell-button-row'}>
                <button
                  className={
                    'button button-push_button button-push_button-small button-push_button-primary table-cell-button cart-search-not-this'
                  }
                  title={'Not this: hide it and push the search away from it (this session only)'}
                  aria-label={'Not this'}
                  data-testid="cart-search-not-this"
                  onClick={(e) => {
                    e.stopPropagation()
                    this.props.onCartSearchMiss!()
                  }}
                >
                  <FontAwesomeIcon icon="ban" />
                </button>
              </span>
            ) : (
              <>
                {R.intersperse<React.ReactNode>(' ', (actions || []) as React.ReactNode[])}{' '}
                {(this.props.listState !== 'carts' ||
                  this.props.mode !== 'app' ||
                  this.props.enabledStoreSearch?.includes('Youtube')) &&
                  this.props.stores.length !== 1 && (
                    <a
                      className="pill pill-link pill-link-collapse table-cell-button"
                      href={`https://www.youtube.com/results?search_query=${searchString}`}
                      title={'Search from Youtube'}
                      onClick={(e) => {
                        e.stopPropagation()
                      }}
                      target={'_blank'}
                    >
                      <FontAwesomeIcon icon={['fab', 'youtube']} />
                      <span className={'pill-link-text'}>Youtube</span>
                      <FontAwesomeIcon icon={'search'} />
                    </a>
                  )}
              </>
            )}
          </div>
        </td>
      </tr>
    )
  }

  // Fit 0–100 for a cart similarity search result, with the explanation in a hover/tap popup.
  renderFitPill() {
    const { group, fit, closerThan, similarity, nextGroup, nextFit } = this.props.cartSearch!
    const groups = this.props.cartSearchGroups || []
    const groupName = groups[group]?.name || `Group ${group + 1}`
    const nextName = nextGroup !== null && nextGroup !== undefined ? groups[nextGroup]?.name : null
    const groupSize = groups[group]?.size
    return (
      <Popup
        className={'cart-search-fit-popup'}
        popupClassName={'popup_content-left'}
        popupAbove={this.props.popupAbove}
        anchor={
          <PillButton
            className={'table-cell-button cart-search-fit'}
            style={{ display: 'flex' }}
            data-testid="cart-search-fit"
          >
            <GroupDot group={group} />
            <span>{fit}</span>
          </PillButton>
        }
      >
        <div className={'cart-search-tooltip'}>
          <strong style={{ fontSize: '115%' }}>Fit {fit}</strong>
          <div>
            Matched to <strong>{groupName}</strong>:{' '}
            {fit >= 50
              ? 'closer to the centre than a typical track in the group'
              : 'further from the centre than a typical track in the group'}
            . 100 is the group's centre, 50 a typical track in the group, 0 twice as far.
          </div>
          <table>
            <tbody>
              <tr>
                <td>Closer than</td>
                <td>
                  {closerThan}% of the group's {groupSize} tracks
                </td>
              </tr>
              <tr>
                <td>Similarity</td>
                <td>{similarity}</td>
              </tr>
              {nextName && (
                <tr>
                  <td>Next group</td>
                  <td>
                    {nextName}, Fit {nextFit}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Popup>
    )
  }
}

export default Track
