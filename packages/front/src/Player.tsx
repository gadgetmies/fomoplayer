import Preview from './Preview'
import Tracks from './Tracks'
import React, { Component } from 'react'
import RecoverableBoundary from './RecoverableBoundary'
import * as R from 'ramda'
import { PlayerHelp } from './PlayerHelp'
import { isSample, isViewingSource, listSource, queueTracks, stepInQueue } from './playQueue'
import {
  isOutsideReviewTab,
  isReviewing,
  isSkippedInReview,
  swipeNotice,
  type CartReview,
  type ReviewState,
} from './cartReview'
import type { PlayingFrom, PlaySource } from './playQueue'
import type { AppState, CartRecord, CartSearch, Follows, Notice, SearchTrack, TrackRow } from './App'
import type { ListRow, TracksProps } from './Tracks'
import type { PreviewProps } from './Preview'
import type { SearchTerm } from './searchTerms'
import type { StoreDetails, UserListTrack } from 'fomoplayer_shared/types'
import type { Cart } from 'fomoplayer_shared/types'

// Stop auto-skipping after this many tracks in a row fail to play, so a store
// outage doesn't race through (and request previews for) the whole list.
const MAX_CONSECUTIVE_PLAYBACK_FAILURES = 3

type PlayerListTracks = Pick<AppState['tracksData']['tracks'], 'new' | 'recentlyAdded'>

// A row of the lists, the cart player or an uploaded sample, with the fields the player reads of every kind (a sample
// has neither).
type PlayerRow = TrackRow & { heard?: string | null; carts?: ({ uuid: string } | null)[] }

export interface PlayerProps {
  mode?: string
  listState?: string
  // The tracks of the cart player (mode 'list') or the user's track lists (mode 'app').
  // TODO(types): the cart player passes an array and the app an object of lists, and both are called `tracks`
  tracks: TrackRow[] | PlayerListTracks
  heardTracks: UserListTrack[]
  carts: CartRecord[]
  stores: StoreDetails[]
  currentTrack?: TrackRow
  playingFrom?: PlayingFrom<TrackRow> | null
  selectedCart?: CartRecord
  searchResults?: TrackRow[]
  cartReview?: CartReview
  initialPosition?: number
  docked?: boolean
  panelOnly?: boolean
  style?: React.CSSProperties
  // TODO(types): `meta` is never passed (App passes newTracks and totalTracks), so the Preview always gets null counts
  meta?: { newTracks: number; totalTracks: number }
  newTracks?: number
  totalTracks?: number
  isMobile?: boolean
  fetchingCartDetails?: boolean
  follows?: Follows
  processingCart?: boolean
  processingTrack?: number | string | null
  notifications?: unknown
  notificationsEnabled?: unknown
  searchTerms?: SearchTerm[]
  searchError?: string
  searchInProgress?: boolean
  sort?: unknown
  cartSearch?: CartSearch | null
  notice?: Notice | null
  loadingMore?: boolean
  hasMore?: boolean
  similarSearch?: { onlyNew?: boolean; newArtistsOnly?: boolean } | null
  onSimilarSearchChange?: (changes: { onlyNew?: boolean; newArtistsOnly?: boolean }) => unknown
  onCartSearchChange?: (changes: Partial<CartSearch>) => unknown
  onCartSearchMiss?: (track: SearchTrack) => unknown
  onSaveCartSearchGroup?: (groupIndex: number, cartName: string) => Promise<unknown>
  onFindSimilarToCart?: (cart: CartRecord | undefined) => unknown
  onSetCurrentTrack: (track: TrackRow, playingFrom?: PlayingFrom<TrackRow> | null) => unknown
  onSetCartReviewEnabled?: (enabled: boolean) => unknown
  onSetCartReviewFilter?: (filter: string) => unknown
  onSetCartStoreFocus?: (store: string | null) => unknown
  onDecideCartTrack?: (trackId: number | string, state: ReviewState) => Promise<ReviewState | undefined>
  onModifyReviewedTracks?: (state: 'accepted' | 'rejected', body: unknown) => Promise<unknown>
  onMarkAcceptedPurchased?: () => Promise<unknown>
  onShowNotice?: (notice: { message: string; onUndo?: () => Promise<void> }) => unknown
  onDismissNotice?: (id?: number) => void
  markHeard: (track: TrackRow) => unknown
  setHeard?: (track: TrackRow | null | undefined, heard: boolean) => unknown
  onAddToCart?: (cartId: number, trackId: number | string) => unknown
  onClosePopups?: () => void
  onCreateCart?: unknown
  onHandleCartButtonClick?: (trackId: number | string, cartId: number, inCart: boolean) => unknown
  onHandleCreateCartClick?: (cartName: string) => Promise<Cart | undefined>
  onIgnoreArtist?: unknown
  onIgnoreArtistsByLabels?: (artistId: number, labelIds: number[], ignore: boolean) => unknown
  onIgnoreLabel?: unknown
  onIgnoreRelease?: unknown
  onLoadMore?: () => unknown
  onLoadMoreCartTracks?: (cartUuid: string | undefined) => Promise<TrackRow[] | null>
  onMarkPurchased?: (trackId: number | string) => unknown
  onMarkAllHeardClicked?: unknown
  onOpenFollowPopup?: (track: TrackRow) => void
  onOpenIgnorePopup?: (track: TrackRow) => void
  onRemoveFromCart?: (cartId: number, trackId: number | string) => unknown
  onRequestNotificationUpdate?: unknown
  onSelectCart?: (selectedCartUuid: string | undefined, reviewView?: CartReview) => unknown
  onSetListState?: unknown
  onUpdateCarts?: unknown
  onUpdateTracksClicked?: () => unknown
  onAddEntityToSearch?: (type: string, id: number, name: string, shift: boolean) => void
}

interface PlayerState {
  listenedTracks: number
  togglingCurrentInCart: boolean
  helpActive: boolean
  enabledStores: string[]
  enabledStoreSearch: string[]
  playbackFailedTrackIds: Set<number | string>
}

class Player extends Component<PlayerProps, PlayerState> {
  consecutivePlaybackFailures: number
  preview: React.RefObject<Preview | null>
  _playPauseDoubleClickStarted?: boolean
  _playPauseDoubleClickTimer?: ReturnType<typeof setTimeout>

  constructor(props: PlayerProps) {
    super(props)
    const allStores = this.props.stores?.map(({ storeName }) => storeName)
    const enabledStores = JSON.parse(window.localStorage.getItem('enabledStores')!) || allStores
    const enabledStoreSearch = JSON.parse(window.localStorage.getItem('enabledStoreSearch')!) || allStores
    this.state = {
      listenedTracks: 0,
      togglingCurrentInCart: false,
      helpActive: false,
      enabledStores,
      enabledStoreSearch,
      playbackFailedTrackIds: new Set(),
    }
    this.consecutivePlaybackFailures = 0

    this.preview = React.createRef<Preview>()
  }

  async componentDidMount() {
    const that = this
    try {
      document.addEventListener('keydown', async (event) => {
        if (event instanceof KeyboardEvent) {
          if (
            (event.target as HTMLInputElement).form ||
            event.altKey ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.target instanceof HTMLInputElement
          ) {
            event.stopPropagation()
            return
          }

          switch (event.key) {
            case 'e':
              await this.playNextTrack()
              break
            case 'q':
              await this.playPreviousTrack()
              break
            case 'w':
              that.preview.current?.togglePlaying('keyboard')
              break
            case 'r':
              await this.playNextUnheard()
              break
            case 'd':
              this.preview.current?.seekForward()
              break
            case 'a':
              this.preview.current?.seekBackward()
              break
            case 'p':
              await this.toggleCurrentInCart()
              break
            default:
          }
        }
      })
      const carts = this.props.carts
      if (carts.length !== 0 && this.props.initialPosition !== undefined) {
        const currentTrack = carts[0].tracks![this.props.initialPosition - 1]
        await this.props.onSetCurrentTrack(currentTrack)
      }
    } catch (e) {
      console.error('Failed to handle key press', e)
    }
  }

  componentDidUpdate(prevProps: PlayerProps) {
    const storesChanged = prevProps.stores !== this.props.stores
    if (!storesChanged || !this.props.stores?.length) return

    const availableStores: string[] = this.props.stores.map(({ storeName }) => storeName)
    const enabledStores = this.state.enabledStores.filter((store) => availableStores.includes(store))
    const enabledStoreSearch = this.state.enabledStoreSearch.filter((store) => availableStores.includes(store))

    const nextState: Partial<PlayerState> = {}
    if (enabledStores.length === 0) {
      nextState.enabledStores = availableStores
      window.localStorage.setItem('enabledStores', JSON.stringify(availableStores))
    }
    if (enabledStoreSearch.length === 0) {
      nextState.enabledStoreSearch = availableStores
      window.localStorage.setItem('enabledStoreSearch', JSON.stringify(availableStores))
    }

    if (Object.keys(nextState).length > 0) {
      this.setState(nextState as PlayerState)
    }
  }

  mergeHeardStatus(tracks: PlayerRow[] | undefined) {
    if (!tracks) return
    this.props.heardTracks.forEach((heardTrack) => {
      const index = tracks.findIndex(
        R.propEq(parseInt(heardTrack.id as unknown as string, 10), 'id') as (row: PlayerRow) => boolean,
      )
      if (index !== -1) {
        tracks[index].heard = heardTrack.heard
      }
    })
  }

  getTracks(): PlayerRow[] {
    let tracks: PlayerRow[]
    if (this.props.mode === 'list') {
      return this.props.tracks as PlayerRow[]
    }

    if (this.props.listState === 'new') {
      tracks = (this.props.tracks as PlayerListTracks).new.slice() as PlayerRow[]
    } else if (this.props.listState === 'heard') {
      tracks = this.props.heardTracks as PlayerRow[]
    } else if (this.props.listState === 'recent') {
      tracks = (this.props.tracks as PlayerListTracks).recentlyAdded.slice() as PlayerRow[]
    } else if (this.props.listState === 'carts') {
      tracks = (this.props.selectedCart?.tracks || []) as PlayerRow[]
    } else if (this.props.listState === 'search') {
      tracks = this.props.searchResults! as PlayerRow[]
    } else {
      tracks = []
    }
    this.mergeHeardStatus(tracks)
    return tracks
  }

  // The list on screen as a play-queue source; null in the embedded cart player.
  getOnScreenSource() {
    if (this.props.mode === 'list') return null
    return listSource({
      listState: this.props.listState!,
      selectedCart: this.props.selectedCart,
      location: window.location,
    })
  }

  // The source the player links back to: none in the cart-only list mode, nor while that source is the view on screen.
  // The docked bar (Settings) and the panel beside Notifications hide the list, so the list there does not count.
  getPlayingFromToShow() {
    const source = this.props.playingFrom?.source
    if (this.props.mode === 'list' || !source) return null
    const listOnScreen = !this.props.docked && !this.props.panelOnly
    const onScreenSource = listOnScreen ? this.getOnScreenSource() : null
    return isViewingSource(source, { onScreenSource, location: window.location }) ? null : source
  }

  // The tracks next / previous step through: the list the current track was started from.
  getQueueTracks(): PlayerRow[] {
    if (this.props.mode === 'list') return this.getTracks()
    return queueTracks(
      this.props.playingFrom,
      { source: this.getOnScreenSource(), tracks: this.getTracks() },
      this.props.currentTrack?.id,
    )
  }

  getTrackIndex(track: TrackRow) {
    return R.findIndex(R.propEq(track.id, 'id'), this.getTracks())
  }

  // Whether next / previous / auto-advance may land on the track. Clicking a row plays it regardless.
  isPlayable(track: TrackRow) {
    if (isSample(track)) return true
    if (isSkippedInReview(track, this.props.cartReview, this.props.playingFrom?.source?.key)) return false
    const storeSlugs = this.props.stores.map(({ storeName }) => storeName.toLowerCase())
    return (track.previews || []).some(({ store }) => storeSlugs.includes(store))
  }

  async jumpTracks(numberOfTracksToJump: number) {
    let queue = this.getQueueTracks()
    const currentId = this.props.currentTrack?.id
    const isPlayable = (track: TrackRow) => this.isPlayable(track)
    let nextTrack = stepInQueue(queue, currentId, numberOfTracksToJump, isPlayable)
    // The loaded rows of the cart under review can all be decided while later pages still hold tracks to review: load
    // the cart's next pages until one has a track to play or the cart has no more. A track started meanwhile (a row
    // clicked) ends the search.
    while (
      !nextTrack &&
      numberOfTracksToJump > 0 &&
      this.isPlayingFromReviewedCart() &&
      this.props.onLoadMoreCartTracks
    ) {
      const appended = await this.props.onLoadMoreCartTracks(this.props.cartReview!.cartUuid)
      if (this.props.currentTrack?.id !== currentId) return
      if (!appended) break
      const queuedIds = new Set(queue.map(({ id }) => id))
      queue = queue.concat(appended.filter(({ id }) => !queuedIds.has(id)))
      nextTrack = stepInQueue(queue, currentId, numberOfTracksToJump, isPlayable)
    }
    if (!nextTrack) {
      if (numberOfTracksToJump > 0) this.setPlaying(false)
      return
    }

    // Load more of New when playback nears its end, while New is both the source and on screen
    const playingFromNew = this.props.playingFrom?.source?.key === 'new' || !this.props.playingFrom?.source
    if (playingFromNew && this.props.listState === 'new' && queue.indexOf(nextTrack) >= queue.length - 1) {
      this.props.onUpdateTracksClicked!()
    }

    // Keep the snapshot in step with the queue, so it holds the tracks paged in since playback started: once the
    // source is off screen, next continues from the current track instead of the top of an older snapshot.
    const playingFrom = this.props.playingFrom
    await this.props.onSetCurrentTrack(nextTrack, playingFrom?.source ? { ...playingFrom, tracks: queue } : undefined)
  }

  // Whether the current track plays from the cart under review, so deciding it moves on and the panel offers review.
  isPlayingFromReviewedCart() {
    const { cartReview, playingFrom, currentTrack } = this.props
    return Boolean(
      currentTrack && isReviewing(cartReview) && playingFrom?.source?.key === `cart:${cartReview!.cartUuid}`,
    )
  }

  // Decides a track of the cart under review from a row, the panel or a swipe. A decision that takes the playing track
  // out of the selected review tab (on All and To review: accepting or rejecting it) first moves on to the next track
  // of the tab; other decisions, and decisions on other tracks, leave playback alone.
  // `undoNotice` (with the track's title) shows a notice with Undo, as a swipe does.
  async decideCartTrack(
    trackId: number | string,
    state: ReviewState,
    { undoNotice }: { undoNotice?: { title: string } } = {},
  ) {
    if (
      this.props.currentTrack?.id === trackId &&
      this.isPlayingFromReviewedCart() &&
      isOutsideReviewTab(state, this.props.cartReview!.reviewFilter)
    ) {
      await this.playNextTrack()
    }
    const previous = await this.props.onDecideCartTrack!(trackId, state)
    if (undoNotice && previous !== undefined && previous !== state) {
      this.props.onShowNotice!({
        message: swipeNotice(state, undoNotice.title),
        onUndo: () => this.props.onDecideCartTrack!(trackId, previous) as Promise<void>,
      })
    }
  }

  async playPreviousTrack() {
    await this.jumpTracks(-1)
  }

  async playNextTrack() {
    await this.jumpTracks(1)
  }

  async playNextUnheard() {
    const currentId = this.props.currentTrack?.id
    const nextUnheard = this.getQueueTracks().find(
      (track) => track.id !== currentId && R.isNil(track.heard) && this.isPlayable(track),
    )
    if (nextUnheard) await this.props.onSetCurrentTrack(nextUnheard)
  }

  async handlePlaybackFailed(track: TrackRow) {
    this.setState(({ playbackFailedTrackIds }) => ({
      playbackFailedTrackIds: new Set(playbackFailedTrackIds).add(track.id),
    }))
    this.consecutivePlaybackFailures++
    if (this.consecutivePlaybackFailures >= MAX_CONSECUTIVE_PLAYBACK_FAILURES) {
      console.warn(`[Player] ${this.consecutivePlaybackFailures} tracks in a row failed to play, stopping`)
      this.consecutivePlaybackFailures = 0
      return
    }
    await this.playNextTrack()
  }

  handlePlaybackStarted(track: TrackRow | undefined) {
    this.consecutivePlaybackFailures = 0
    if (!this.state.playbackFailedTrackIds.has(track!.id)) return
    this.setState(({ playbackFailedTrackIds }) => {
      const ids = new Set(playbackFailedTrackIds)
      ids.delete(track!.id)
      return { playbackFailedTrackIds: ids }
    })
  }

  setPlaying(playing: boolean) {
    this.preview.current?.setPlaying(playing)
  }

  async toggleCurrentInCart() {
    this.setState({ togglingCurrentInCart: true })
    await (this.isCurrentInDefaultCart() ? this.props.onRemoveFromCart : this.props.onAddToCart)!(
      this.getDefaultCart()!.id,
      this.props.currentTrack!.id,
    )
    this.setState({ togglingCurrentInCart: false })
  }

  isCurrentInDefaultCart() {
    const currentTrack = this.props.currentTrack
    const defaultCart = this.getDefaultCart()
    if (!currentTrack || !defaultCart) return null
    const liveRow = this.getTracks().find(R.propEq(currentTrack.id, 'id') as (row: PlayerRow) => boolean)
    const carts = (liveRow && liveRow.carts) || (currentTrack as PlayerRow).carts || []
    return carts.some((c) => c && c.uuid === defaultCart.uuid) ? true : null
  }

  getDefaultCart() {
    return this.props.carts.find(R.prop('isDefault'))
  }

  async handlePlayPauseToggle(playing: boolean, source?: string) {
    if (this.props.mode !== 'app') return
    if (!['keyboard', 'media'].includes(source!)) return

    // Double-pressing play/pause to add the current track to the default cart
    // is opt-out and configurable per device (see the Player settings tab).
    if ((localStorage.getItem('playPauseDoubleClickAddToCart') || 'true') !== 'true') return

    // The flag is kept on the instance rather than in state on purpose:
    // media-key events arrive in the same React 18 batch, so a setState flag
    // would still read its stale value on the second event and the
    // double-click would never be detected. The window defaults wide (1s)
    // because on AirPods a fast double-press triggers the OS skip gesture, so
    // the two play/pause presses must be deliberately spaced out to reach us.
    const delay = parseInt(localStorage.getItem('playPauseDoubleClickDelay')!, 10) || 1000
    if (this._playPauseDoubleClickStarted) {
      clearTimeout(this._playPauseDoubleClickTimer)
      this._playPauseDoubleClickStarted = false
      const configuredCartId = localStorage.getItem('playPauseDoubleClickCartId')
      const targetCart =
        (configuredCartId && this.props.carts.find((cart) => String(cart.id) === configuredCartId)) ||
        this.getDefaultCart()
      if (targetCart && this.props.currentTrack) {
        await this.props.onAddToCart!(targetCart.id, this.props.currentTrack.id)
      }
    } else {
      this._playPauseDoubleClickStarted = true
      this._playPauseDoubleClickTimer = setTimeout(() => {
        this._playPauseDoubleClickStarted = false
      }, delay)
    }
  }

  toggleStoreEnabled(storeName: string) {
    const { enabledStores } = this.state
    const newState = enabledStores.includes(storeName)
      ? enabledStores.filter((name) => name !== storeName)
      : [...enabledStores, storeName]

    window.localStorage.setItem('enabledStores', JSON.stringify(newState))

    this.setState({
      enabledStores: newState,
    })
  }

  toggleStoreSearchEnabled(storeName: string) {
    const { enabledStoreSearch } = this.state
    const newState = enabledStoreSearch.includes(storeName)
      ? enabledStoreSearch.filter((name) => name !== storeName)
      : [...enabledStoreSearch, storeName]

    window.localStorage.setItem('enabledStoreSearch', JSON.stringify(newState))

    this.setState({
      enabledStoreSearch: newState,
    })
  }

  async refreshListAndClosePopups() {
    await this.props.onUpdateTracksClicked!()
    this.props.onClosePopups!()
  }

  async markHeard(id: number | string) {
    const track =
      this.getQueueTracks().find(R.propEq(id, 'id') as (row: TrackRow) => boolean) ||
      (this.props.currentTrack?.id === id ? this.props.currentTrack : undefined)
    if (track) return this.props.markHeard(track)
  }

  async toggleHeard(id: number, heard: boolean) {
    return this.props.setHeard!(this.getTracks().find(R.propEq(id, 'id') as (row: PlayerRow) => boolean), heard)
  }

  render() {
    const tracks = this.getTracks()
    const currentTrack = this.props.currentTrack
    const liveCurrentRow = currentTrack ? tracks.find(({ id }) => id === currentTrack.id) : null
    const currentCarts =
      (liveCurrentRow && liveCurrentRow.carts) || (currentTrack && (currentTrack as PlayerRow).carts) || []
    const inCarts = currentTrack
      ? this.props.carts.filter((cart) => currentCarts.some((c) => c && c.uuid === cart.uuid))
      : []
    const selectedCartId = this.props.selectedCart?.id
    const selectedCartIsPurchased = this.props.selectedCart?.isPurchased
    const defaultCart = this.props.carts.find(R.prop('isDefault'))
    const inDefaultCart = !!(defaultCart && currentTrack && currentCarts.some((c) => c && c.uuid === defaultCart.uuid))
    const inCurrentCart = inCarts.find(({ id }) => id === selectedCartId)
    const cartReview = this.props.cartReview
    // Only in the reviewed cart's own view: not over Discover, Notifications or the docked bar in Settings.
    const reviewControls =
      this.props.mode === 'app' &&
      this.props.listState === 'carts' &&
      !this.props.docked &&
      !this.props.panelOnly &&
      this.props.selectedCart?.uuid === cartReview?.cartUuid &&
      this.isPlayingFromReviewedCart() &&
      Object.prototype.hasOwnProperty.call(cartReview!.states, currentTrack!.id)
        ? {
            state: cartReview!.states[currentTrack!.id],
            onDecide: (state: ReviewState) => this.decideCartTrack(currentTrack!.id, state),
          }
        : null

    return (
      <div
        className={`page-container${this.props.docked ? ' page-container--docked' : ''}`}
        // panelOnly: the Preview panel above a page that brings its own lists (Notifications)
        style={{
          flexDirection: 'column',
          // Docked, the bar's popups open above it, outside this container
          overflow: this.props.docked ? 'visible' : 'hidden',
          ...(this.props.panelOnly ? { flex: '0 0 auto' } : {}),
          ...this.props.style,
        }}
      >
        <PlayerHelp
          active={this.state.helpActive}
          onActiveChanged={(active) => this.setState({ helpActive: active })}
        />
        <RecoverableBoundary part="player" label="The player">
          <Preview
            carts={this.props.carts}
            currentTrack={currentTrack}
            follows={this.props.follows}
            inCarts={inCarts}
            defaultCartId={defaultCart?.id}
            inDefaultCart={inDefaultCart}
            inCurrentCart={inCurrentCart}
            selectedCartId={selectedCartId}
            listState={this.props.listState!}
            mode={this.props.mode}
            newTracks={this.props.meta ? this.props.meta.newTracks - this.state.listenedTracks : null}
            processingCart={this.props.processingCart}
            processingTrack={this.props.processingTrack}
            selectedCart={this.props.selectedCart}
            selectedCartIsPurchased={selectedCartIsPurchased}
            // TODO(types): in the app `tracks` is an object of lists, which has no length, so the hint is never shown
            showHint={(this.props.tracks as PlayerRow[]).length === 0}
            stores={this.props.stores}
            togglingCurrentInCart={this.state.togglingCurrentInCart}
            totalTracks={this.props.meta ? this.props.meta.totalTracks : null}
            isMobile={this.props.isMobile}
            ref={this.preview}
            markHeard={this.markHeard.bind(this)}
            onCartButtonClick={this.props.onHandleCartButtonClick?.bind(this)}
            onCreateCartClick={this.props.onHandleCreateCartClick?.bind(this)}
            onFollowClicked={() => this.props.onOpenFollowPopup!(currentTrack!)}
            onHelpButtonClicked={() => this.setState({ helpActive: !this.state.helpActive })}
            onIgnoreClicked={() => this.props.onOpenIgnorePopup!(currentTrack!)}
            onMarkAllHeardClicked={this.props.onMarkAllHeardClicked}
            onMarkPurchasedButtonClick={this.props.onMarkPurchased}
            onNext={() => this.playNextTrack()}
            // Preview hands the track back that it got as its current track
            onPlaybackFailed={this.handlePlaybackFailed.bind(this) as PreviewProps['onPlaybackFailed']}
            onPlaybackStarted={this.handlePlaybackStarted.bind(this) as PreviewProps['onPlaybackStarted']}
            onPlayPauseToggle={this.handlePlayPauseToggle.bind(this)}
            onPrevious={() => this.playPreviousTrack()}
            onToggleCurrentInCart={this.toggleCurrentInCart.bind(this)}
            onAddEntityToSearch={this.props.onAddEntityToSearch}
            docked={this.props.docked}
            playingFrom={this.getPlayingFromToShow()}
            reviewControls={reviewControls}
          />
        </RecoverableBoundary>
        <div style={{ display: this.props.docked || this.props.panelOnly ? 'none' : 'contents' }}>
          <RecoverableBoundary part="tracks" label="The track list">
            <Tracks
              mode={this.props.mode}
              carts={this.props.carts}
              fetchingCartDetails={this.props.fetchingCartDetails}
              notifications={this.props.notifications}
              selectedCart={this.props.selectedCart}
              selectedCartIsPurchased={selectedCartIsPurchased}
              tracks={tracks as ListRow[]}
              stores={this.props.stores}
              listState={this.props.listState!}
              currentTrack={(currentTrack || {}).id}
              playbackFailedTrackIds={this.state.playbackFailedTrackIds}
              processingCart={this.props.processingCart}
              processingTrack={this.props.processingTrack}
              follows={this.props.follows}
              notificationsEnabled={this.props.notificationsEnabled}
              searchTerms={this.props.searchTerms}
              cartSearch={this.props.cartSearch}
              onCartSearchChange={this.props.onCartSearchChange}
              similarSearch={this.props.similarSearch}
              onSimilarSearchChange={this.props.onSimilarSearchChange}
              onCartSearchMiss={this.props.onCartSearchMiss}
              onSaveCartSearchGroup={this.props.onSaveCartSearchGroup}
              onFindSimilarToCart={this.props.onFindSimilarToCart}
              searchInProgress={this.props.searchInProgress}
              searchError={this.props.searchError}
              sort={this.props.sort}
              enabledStores={this.state.enabledStores}
              enabledStoreSearch={this.state.enabledStoreSearch}
              loadingMore={this.props.loadingMore}
              hasMore={this.props.hasMore}
              onAddToCart={this.props.onAddToCart}
              onCartButtonClick={this.props.onHandleCartButtonClick?.bind(this)}
              onCreateCart={this.props.onCreateCart}
              onCreateCartClick={this.props.onHandleCreateCartClick?.bind(this)}
              onFollowClicked={this.props.onOpenFollowPopup?.bind(this)}
              // TODO(types): Tracks calls this with `{ artistIds, labelIds }`, but App's handler takes (artistId, labelIds, ignore)
              onIgnoreArtistsByLabels={
                this.props.onIgnoreArtistsByLabels as unknown as TracksProps['onIgnoreArtistsByLabels']
              }
              onIgnoreClicked={this.props.onOpenIgnorePopup?.bind(this)}
              onLoadMore={this.props.onLoadMore}
              onMarkPurchasedButtonClick={this.props.onMarkPurchased}
              onPreviewRequested={(requestedTrack) => {
                const requestedTrackIndex = this.getTrackIndex(requestedTrack)
                const trackCount = this.getTracks().length - 1
                if (requestedTrackIndex === trackCount) this.props.onUpdateTracksClicked!()
                const source = this.getOnScreenSource()
                this.props.onSetCurrentTrack(requestedTrack, source ? { source, tracks: this.getTracks() } : null)
              }}
              onRemoveFromCart={this.props.onRemoveFromCart}
              onRequestNotificationUpdate={this.props.onRequestNotificationUpdate}
              onSelectCart={this.props.onSelectCart?.bind(this)}
              onToggleStoreEnabled={this.toggleStoreEnabled.bind(this)}
              onToggleStoreSearchEnabled={this.toggleStoreSearchEnabled.bind(this)}
              onUpdateCarts={this.props.onUpdateCarts}
              onUpdateTracksClicked={this.props.onUpdateTracksClicked}
              onMarkHeardButtonClick={this.markHeard.bind(this)}
              onToggleHeard={this.toggleHeard.bind(this)}
              onAddEntityToSearch={this.props.onAddEntityToSearch}
              cartReview={this.props.mode === 'app' ? cartReview : undefined}
              notice={this.props.notice}
              onSetCartReviewEnabled={this.props.onSetCartReviewEnabled}
              onSetCartReviewFilter={this.props.onSetCartReviewFilter}
              onSetCartStoreFocus={this.props.onSetCartStoreFocus}
              onDecideCartTrack={this.decideCartTrack.bind(this)}
              onModifyReviewedTracks={this.props.onModifyReviewedTracks}
              onMarkAcceptedPurchased={this.props.onMarkAcceptedPurchased}
              onShowNotice={this.props.onShowNotice}
              onDismissNotice={this.props.onDismissNotice}
            />
          </RecoverableBoundary>
        </div>
      </div>
    )
  }
}

export default Player
