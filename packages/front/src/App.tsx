import React, { Component } from 'react'
import * as R from 'ramda'
import { Router, Redirect, Route, withRouter } from 'react-router-dom'
import type { RouteComponentProps } from 'react-router-dom'
import { ErrorBoundary } from 'react-error-boundary'
import { CrashTest, ErrorFallback, reportRenderError } from './ErrorFallback'
import ErrorNotice from './ErrorNotice'
import ErrorNoticeContext from './ErrorNoticeContext'
import type { ErrorNoticeRequest } from './ErrorNoticeContext'
import RecoverableBoundary from './RecoverableBoundary'
import { describeError, isNoise, mergeNotice } from './frontErrors'
import Login from './UserLogin'
import Player from './Player'
import './App.css'
import Settings from './Settings'
import Spinner from './Spinner'
import Admin from './Admin'
import AdminDuplicates from './AdminDuplicates'
import AdminMislabeled from './AdminMislabeled'
import AdminArtistSplit from './AdminArtistSplit'
import AdminJobs from './AdminJobs'
import { launchMessages } from './launchMessages'

import { requestJSONwithCredentials, requestWithCredentials } from './request-json-with-credentials'
import config from './config'

import 'typeface-lato'
import { library } from '@fortawesome/fontawesome-svg-core'
import { fas } from '@fortawesome/free-solid-svg-icons'
import { far } from '@fortawesome/free-regular-svg-icons'
import { fab } from '@fortawesome/free-brands-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import Onboarding from './Onboarding'
import TopBar from './TopBar'
import { trackArtistsAndTitleText } from './trackFunctions'
import FollowPopup from './FollowPopup'
import IgnorePopup from './IgnorePopup'
import KeyboardShortcutsPopup from './KeyboardShortcutsPopup'

import { isMobile } from 'react-device-detect'
import { isSample } from './playQueue'
import {
  applyLocalDecisions,
  countsAfterDecision,
  emptyCartReview,
  isReviewing,
  matchesReviewFilter,
  reviewedTracksNotice,
  reviewQuery,
  reviewRequestStores,
  reviewStatesOf,
} from './cartReview'
import NotificationsPage from './NotificationsPage'
import { loadUnreadNotificationCount } from './audioSamplesApi'

// How often the bell's unread count is refreshed while the page is visible
const UNREAD_COUNT_POLL_MS = 60 * 1000
import { events, subscribe, unsubscribe } from './events'
import {
  parseSearchTerms,
  searchTermsToString,
  searchTermsToQueryString,
  addEntityTerm,
  entityNamesToUrlParam,
  applyEntityNamesFromUrlParam,
  findCartSearchTerm,
} from './searchTerms'
import { SearchViewCache, browserHistory, searchFromLocation, searchKeyOf, writeSearchAddress } from './searchHistory'
import type { SearchFilters, SearchAddressMode } from './searchHistory'
import type { SearchTerm } from './searchTerms'
import type { PlayingFrom, PlaySource, SampleTrack } from './playQueue'
import type { CartReview, ReviewState } from './cartReview'
import type { ErrorNotice as ErrorNoticeState } from './frontErrors'
import type { LaunchMessage } from './launchMessages'
import type {
  ArtistFollow,
  Cart,
  CartDetailsResponse,
  CartReviewCounts,
  LabelFollow,
  Page,
  ScoreWeight,
  SearchNotification,
  StoreDetails,
  Track,
  TrackCartRef,
  UserListTrack,
  UserCapabilities,
  UserSettings,
  UserTrackListResponse,
  UserTracksResponse,
} from 'fomoplayer_shared/types'

library.add(fas, far, fab)

// import injectTapEventPlugin from 'react-tap-event-plugin';
// injectTapEventPlugin();

// A row of a track list: a track of the API (a search result, a cart row or a row of the user's lists), or a sample
// item the player can play (see sampleAsTrack in playQueue.ts).
export type TrackRow = Track | UserListTrack | SampleTrack
type CartMembership = TrackCartRef[] | undefined

// What the cart helpers need of a track row.
interface RowLike {
  id: number | string
}

// A cart as the state keeps it: the cart's record, with its loaded tracks once they were fetched.
export interface CartRecord<R extends RowLike = TrackRow> extends Cart {
  tracks?: R[]
  deleted?: boolean
  review?: NonNullable<CartDetailsResponse['cart']['review']>
}

type TrackListName = 'new' | 'heard' | 'recentlyAdded'
type TrackLists = Record<TrackListName, UserListTrack[]>

interface TracksData {
  tracks: TrackLists
  meta: { totalTracks: number; newTracks: number }
}

// A search the user left, kept by the search view cache to be shown again (see saveShownSearch).
interface SearchView {
  searchTerms: SearchTerm[]
  searchResults: SearchTrack[]
  searchError: string | undefined
  cartSearch: CartSearch | null
  page: Page | undefined
  offset: number
}

// A track the user marked as a miss in a cart search; the search moves away from it.
interface CartSearchMiss {
  id: number | string
  label: string
}

// Details of the cart that a similarity search is made for; `groups` and `map` come from the API as they are.
interface CartSearchResult {
  k: number
  autoK: number
  maxK: number
  groups: unknown[]
  map: { members: { group: number; trackId: number }[] }
  excluded: { heard: number; ignored: number; purchased: number; knownArtists: number }
  cartTracks: unknown
  tracks: SearchTrack[]
  reason?: string
}

export interface CartSearch {
  uuid: string | number | undefined
  name: string | undefined
  query: string
  addedSince: string | null
  k: number | null
  newArtistsOnly: boolean
  onlyNew: boolean
  misses: CartSearchMiss[]
  chip: 'all' | number
  mapOpen: boolean
  saved: { k: number | null; group: number; name: string }[]
  result: CartSearchResult | null
  toast: string
}

// A track of a search; the tracks of a cart search also say which group they belong to.
export type SearchTrack = Track & { cartSearch?: { group: number } }

interface CartPagination {
  offset: number
  count: number
  total: number
  loadingMore: boolean
}

export interface Notice {
  id: number
  message: string
  onUndo?: () => Promise<void>
}

// One change of the user's search notifications: subscribe to (`add`) or unsubscribe from (`remove`) a text in a store.
interface NotificationOperation {
  op: 'add' | 'remove'
  storeName: string
  text: string
}

// A type alias, not an interface, so that it is assignable to FollowsLike (an index signature) in the components.
export type Follows = {
  artists: ArtistFollow[]
  labels: LabelFollow[]
}

export interface AppState {
  launchMessage: LaunchMessage
  carts: CartRecord[]
  stores: StoreDetails[]
  // Initially an empty object, then the list the API returns.
  scoreWeights: ScoreWeight[] | Record<string, never>
  notifications: SearchNotification[]
  loggedIn: boolean
  loading: boolean
  tracksData: TracksData
  initialPosition?: number
  processingCart: boolean
  processingTrack: number | string | null
  fetchingCartDetails: boolean
  userSettings: Partial<UserSettings>
  isAdmin: boolean
  isMobile: boolean
  onboarding: boolean
  searchTerms: SearchTerm[]
  searchFilters: SearchFiltersState
  searchInProgress: boolean
  searchError: string | undefined
  searchResults: SearchTrack[]
  cartSearch: CartSearch | null
  searchBarResetCount: number
  listState: string
  currentTrack: TrackRow | undefined
  unreadNotificationCount: number
  // The list the current track was started from ({ source, tracks }); next / previous step through it.
  playingFrom: PlayingFrom<TrackRow> | null
  heardTracks: UserListTrack[]
  selectedCartUuid: string | undefined
  selectedCart: CartRecord | undefined
  mode: 'app' | 'list' | undefined
  loadingMore: boolean
  trackOffsets: { new: number; heard: number; recent: number; search: number }
  // The latest page ({ offset, limit, total }) of each list, by list state.
  pages: Record<string, Page>
  cartPagination: CartPagination | null
  notHeardBefore: string | null
  // The review view of the selected cart (see cartReview.ts).
  cartReview: CartReview
  // The one-line notice under the cart bar, with an optional Undo.
  notice: Notice | null
  // The error notice below the top bar (see frontErrors.ts).
  errorNotice: ErrorNoticeState | null
  // Set later on, not by the constructor:
  follows?: Follows
  listenedTracks?: number
  followPopupOpen?: boolean
  followPopupTrack?: TrackRow
  ignorePopupOpen?: boolean
  ignorePopupTrack?: TrackRow
  keyboardShortcutsPopupOpen?: boolean
  modifyingNotification?: boolean
  newCartName?: string
}

// The filters of a search as the app keeps them: the address' filters, or the ones a search event brought.
export interface SearchFiltersState extends Partial<SearchFilters> {
  [filter: string]: unknown
}

// What the search event (see events.ts) carries: the query, the names of its entity terms and any filters.
interface SearchEventDetail {
  q: string
  names?: string
  [filter: string]: unknown
}

const logoutPath = '/auth/logout'
const defaultTracksData = { tracks: { new: [], heard: [], recentlyAdded: [] }, meta: { totalTracks: 0, newTracks: 0 } }

const CART_TRACKS_PAGE_SIZE = 20
// The API names of the user's track lists, by list state.
const USER_TRACK_LISTS: Record<string, TrackListName> = { new: 'new', heard: 'heard', recent: 'recentlyAdded' }
// Cart search details when the cart is not found (meta.cartSearch is then null).
const emptyCartSearchResult: Omit<CartSearchResult, 'tracks'> = {
  k: 0,
  autoK: 0,
  maxK: 0,
  groups: [],
  map: { members: [] },
  excluded: { heard: 0, ignored: 0, purchased: 0, knownArtists: 0 },
  cartTracks: null,
}

const buildLoginReturnPath = () => {
  const params = new URLSearchParams(window.location.search)
  params.delete('loginFailed')
  const query = params.toString()
  return `${window.location.pathname}${query ? `?${query}` : ''}`
}

const deduplicateTracks = <T extends { id: number | string }>(existingTracks: T[], newTracks: T[]): T[] => {
  const existingIds = new Set(existingTracks.map((track) => track.id))
  const uniqueNewTracks = newTracks.filter((track) => !existingIds.has(track.id))
  return [...existingTracks, ...uniqueNewTracks]
}

// Returns a new track row with `carts` patched: { uuid } appended (op === 'add')
// or filtered out (op === 'remove'). Idempotent — adding an already-present
// uuid is a no-op, removing an absent uuid is a no-op. Always returns a fresh
// object so React state updates are observable; `carts` is always normalised
// to an array (defaults to [] if absent or non-array on input).
export const patchTrackCarts = <T extends object | null | undefined>(
  track: T,
  cartUuid: string | undefined,
  op: 'add' | 'remove',
): T => {
  if (!track || typeof track !== 'object') return track
  const carts = (track as { carts?: unknown }).carts
  const existing = (Array.isArray(carts) ? carts : []) as (TrackCartRef | null)[]
  if (op === 'add') {
    if (existing.some((c) => c && c.uuid === cartUuid)) return { ...track, carts: existing }
    return { ...track, carts: existing.concat({ uuid: cartUuid as string }) }
  }
  if (op === 'remove') {
    if (!existing.some((c) => c && c.uuid === cartUuid)) return { ...track, carts: existing }
    return { ...track, carts: existing.filter((c) => !c || c.uuid !== cartUuid) }
  }
  return track
}

// Walks every track-row-bearing slice of state, applies patchTrackCarts to
// rows whose id matches `trackId`, and returns the patched slices. Slices that
// don't contain the affected track are returned unchanged (referentially
// equal) so React reconciliation skips them.
export interface TrackSlices {
  new?: RowLike[] | null
  heard?: RowLike[] | null
  recentlyAdded?: RowLike[] | null
  searchResults?: RowLike[] | null
  selectedCartTracks?: RowLike[] | null
}

export const patchTrackCartMembership = <S extends TrackSlices>(
  slices: S,
  trackId: number | string,
  cartUuid: string | undefined,
  op: 'add' | 'remove',
): S => {
  const patchArray = <T extends RowLike>(arr: T[] | null | undefined): T[] | null | undefined => {
    if (!Array.isArray(arr)) return arr
    let changed = false
    const out = arr.map((t) => {
      if (!t || t.id !== trackId) return t
      const patched = patchTrackCarts(t, cartUuid, op)
      if (patched !== t) changed = true
      return patched
    })
    return changed ? out : arr
  }
  return {
    new: patchArray(slices.new),
    heard: patchArray(slices.heard),
    recentlyAdded: patchArray(slices.recentlyAdded),
    searchResults: patchArray(slices.searchResults),
    selectedCartTracks: patchArray(slices.selectedCartTracks),
  } as unknown as S
}

// The number of the cart's tracks the loaded rows cover on the server, i.e. the offset of the next page: rows kept on
// screen after being removed from the cart are no longer in the cart on the server and do not count.
export const loadedCartTrackCount = (tracks: RowLike[] | null | undefined, cartUuid: string | undefined): number =>
  (tracks || []).filter(
    (t) => t && ((t as { carts?: CartMembership }).carts || []).some((c) => c && c.uuid === cartUuid),
  ).length

// Cart records from `/me/carts` (no tracks) keeping the tracks already loaded for each cart.
export const mergeCartListPreservingTracks = <R extends RowLike = TrackRow>(
  existingCarts: CartRecord<R>[] | null | undefined,
  freshCarts: CartRecord<R>[],
): CartRecord<R>[] =>
  freshCarts.map((cart) => {
    const existing = (existingCarts || []).find(({ uuid }) => uuid === cart.uuid)
    return existing && existing.tracks && !cart.tracks ? { ...cart, tracks: existing.tracks } : cart
  })

// A cart response ({ cart, tracks, page }) as the cart record kept in the state: the cart's fields with its tracks.
export const cartRecord = ({
  cart,
  tracks,
}: {
  cart: CartDetailsResponse['cart']
  tracks: TrackRow[]
}): CartRecord => ({ ...cart, tracks })

// Merges PATCH /carts/:id/tracks response onto an existing cart record without
// replacing the in-memory `tracks` array wholesale. The PATCH response carries
// the cart's first page; we keep the user's already-loaded tracks (which may
// extend past the first page after infinite-scroll) and splice the single
// added/removed row in place. Top-level metadata (name, storeDetails,
// trackCount, etc.) is taken from the PATCH response.
// `keepRemovedRow` leaves a removed track's row in place (the cart on screen keeps listing it, with an add button,
// until the cart is reloaded); otherwise the row is spliced out.
export const mergeCartDetailsPreservingTracks = <R extends RowLike = TrackRow>(
  existing: Partial<CartRecord<R>> | null | undefined,
  response: Partial<CartRecord<R>> | null | undefined,
  {
    addedTrackId,
    removedTrackId,
    keepRemovedRow = false,
  }: { addedTrackId?: number | string; removedTrackId?: number | string; keepRemovedRow?: boolean } = {},
): CartRecord<R> & { tracks: R[] } => {
  const existingTracks = (existing && existing.tracks) || []
  let nextTracks = existingTracks
  if (removedTrackId != null) {
    if (keepRemovedRow) return { ...existing, ...response, tracks: existingTracks } as CartRecord<R> & { tracks: R[] }
    const idx = existingTracks.findIndex((t) => t && t.id === removedTrackId)
    if (idx !== -1) {
      nextTracks = existingTracks.slice(0, idx).concat(existingTracks.slice(idx + 1))
    }
  } else if (addedTrackId != null) {
    const responseTracks = (response && response.tracks) || []
    const newRow = responseTracks.find((t) => t && t.id === addedTrackId)
    if (newRow && !existingTracks.some((t) => t && t.id === addedTrackId)) {
      nextTracks = [newRow].concat(existingTracks)
    }
  }
  return { ...existing, ...response, tracks: nextTracks } as CartRecord<R> & { tracks: R[] }
}

// The crash test of the whole page names no part; the JavaScript component infers its `part` prop as required.
const CrashTestRoot = CrashTest as React.FC<{ part?: string; restores?: number }>

const Root = (props: React.HTMLAttributes<HTMLDivElement>) => (
  <div className="root" style={{ height: '100vh' }} {...props} />
)

interface LocationWatcherProps extends RouteComponentProps {
  onLocationChange: (location: RouteComponentProps['location']) => void
}

class LocationWatcherBase extends Component<LocationWatcherProps> {
  componentDidMount() {
    this.props.onLocationChange(this.props.location)
  }

  componentDidUpdate(prevProps: LocationWatcherProps) {
    if (prevProps.location !== this.props.location) {
      this.props.onLocationChange(this.props.location)
    }
  }

  render() {
    return null
  }
}

const LocationWatcher = withRouter(LocationWatcherBase)

// Handlers of window events, search events and requests in flight are kept on the instance, outside the state.
class App extends Component<Record<string, never>, AppState> {
  searchEventHandler: (params: CustomEvent<SearchEventDetail>) => Promise<void>
  windowErrorHandler: (event: ErrorEvent) => void
  unhandledRejectionHandler: (event: PromiseRejectionEvent) => void
  shownSearch: { key: string; searchTerms: SearchTerm[]; loaded: boolean } | null | undefined
  searchViews: SearchViewCache<SearchView>
  reviewDroppedRows: Map<number | string, { track: TrackRow; index: number }>
  lastLocationSignature: string
  cartPageRequest?: Promise<TrackRow[] | null> | null
  cartTracksGeneration?: number
  searchRequestId?: number
  unreadCountTimer?: ReturnType<typeof setInterval>
  refreshUnreadNotificationCountHandler?: () => Promise<void>
  errorNoticeId?: number
  noticeId?: number

  constructor(props: Record<string, never>) {
    super(props)
    const { listState, currentTrack, playingFromSource } =
      JSON.parse(window.localStorage.getItem('currentTrack') as string) || {}

    const searchParams = new URLSearchParams(window.location.search)
    const filters = {
      sort: searchParams.get('sort') || '-released',
      limit: searchParams.get('limit') || 100,
      addedSince: searchParams.get('addedSince') || '',
      onlyNew: searchParams.get('onlyNew') || '',
      newArtistsOnly: searchParams.get('newArtistsOnly') || '',
    }

    // A search started outside the search bar (the player's "Find similar"): `names` gives the display names of its
    // entity terms in the URL's `names` format, so the bar need not look them up. New artists only starts unticked
    // for every such search, as in a cart search.
    this.searchEventHandler = async function (this: App, params: CustomEvent<SearchEventDetail>) {
      const { q, names, ...rest } = params.detail
      const searchTerms = applyEntityNamesFromUrlParam(parseSearchTerms(q), names || '')
      await this.replaceSearch(searchTerms, { ...filters, newArtistsOnly: '', ...rest })
    }.bind(this)

    const searchQuery = searchParams.get('q') || ''
    const searchTerms = applyEntityNamesFromUrlParam(parseSearchTerms(searchQuery), searchParams.get('names') || '')
    const isSearchPath = window.location.pathname.match(/^\/search\/?$/)
    const initialListState = searchTerms.length > 0 && isSearchPath ? 'search' : listState || 'new'

    // The search on screen: { key, searchTerms, loaded } (see searchHistory.ts). The one in the address is searched
    // once the user is known (componentDidMount).
    const initialSearch = searchFromLocation(window.location)
    this.shownSearch = initialSearch && {
      key: initialSearch.key,
      searchTerms: initialSearch.searchTerms,
      loaded: false,
    }
    // The searches left in this page load, shown again at once on Back and Forward.
    this.searchViews = new SearchViewCache<SearchView>()

    this.state = {
      launchMessage: launchMessages[Math.floor(Math.random() * launchMessages.length)],
      carts: [],
      stores: [],
      scoreWeights: {},
      notifications: [],
      loggedIn: false,
      loading: true,
      tracksData: defaultTracksData,
      initialPosition: undefined,
      processingCart: false,
      processingTrack: null,
      fetchingCartDetails: false,
      userSettings: {},
      isAdmin: false,
      isMobile,
      onboarding: false,
      searchTerms,
      searchFilters: filters,
      searchInProgress: false,
      searchError: undefined,
      searchResults: [],
      cartSearch: null,
      searchBarResetCount: 0,
      listState: initialListState,
      currentTrack,
      unreadNotificationCount: 0,
      // The list the current track was started from ({ source, tracks }); next / previous step through it.
      playingFrom: playingFromSource ? { source: playingFromSource, tracks: [] } : null,
      heardTracks: defaultTracksData.tracks.heard,
      selectedCartUuid: undefined,
      selectedCart: undefined,
      mode: undefined,
      loadingMore: false,
      trackOffsets: { new: 0, heard: 0, recent: 0, search: 0 },
      // The latest page ({ offset, limit, total }) of each list, by list state.
      pages: {},
      cartPagination: null,
      notHeardBefore: null,
      // The review view of the selected cart (see cartReview.ts).
      cartReview: emptyCartReview,
      // The one-line notice under the cart bar, with an optional Undo: { id, message, onUndo }.
      notice: null,
      // The error notice below the top bar: { id, message, count, offerReload } (see frontErrors.ts).
      errorNotice: null,
    }
    this.showErrorNotice = this.showErrorNotice.bind(this)
    this.dismissErrorNotice = this.dismissErrorNotice.bind(this)
    // Errors thrown outside rendering (handlers, timers, promises nobody caught) only show the notice: the page and its
    // state stay as they are.
    this.windowErrorHandler = (event: ErrorEvent) => {
      if (isNoise({ error: event.error, message: event.message })) return
      this.showErrorNotice({ message: describeError(event.error || event.message) })
    }
    this.unhandledRejectionHandler = (event: PromiseRejectionEvent) => {
      if (isNoise({ error: event.reason })) return
      this.showErrorNotice({ message: describeError(event.reason) })
    }
    // Rows a review decision took out of the selected tab, by track id, so an Undo can put them back in place.
    this.reviewDroppedRows = new Map()

    this.lastLocationSignature = ''
  }

  setListState(listState: string) {
    this.setState({ listState })
    window.history.replaceState(undefined, '', `/${listState}`)
  }

  hasMoreTracks(): boolean {
    const { listState, pages, trackOffsets, cartPagination } = this.state
    if (['new', 'heard', 'recent', 'search'].includes(listState)) {
      const page = pages[listState]
      return page ? trackOffsets[listState as keyof AppState['trackOffsets']] < page.total : false
    } else if (listState === 'carts') {
      return cartPagination ? cartPagination.offset + cartPagination.count < cartPagination.total : false
    }
    return true
  }

  async loadMoreTracks() {
    const { listState, loadingMore, selectedCartUuid } = this.state
    if (!this.hasMoreTracks()) return

    if (listState === 'search') {
      // A page appended while a new search is in flight would take over its request id: the new search's results
      // would be dropped and Searching would never clear (the empty list asks for more as Find similar starts).
      if (loadingMore || this.state.searchInProgress) return
      await this.search(this.state.searchTerms, this.state.searchFilters, true)
    } else if (['new', 'heard', 'recent'].includes(listState)) {
      if (loadingMore) return
      this.setState({ loadingMore: true })
      await this.updateTracks(true)
    } else if (listState === 'carts') {
      await this.loadMoreCartTracks(selectedCartUuid)
    }
  }

  // Appends the next page of the selected cart (`cartUuid`) to its rows. Resolves to the rows it appended, or null when
  // nothing was loaded: the cart has no more pages, another cart is selected, or the request failed. A call while a
  // page is loading waits for that page, so a scroll and the player never fetch the same page twice. It resolves once
  // the page is in this.state, so a call made right after it (the player looking further for a track to review)
  // continues from that page.
  loadMoreCartTracks(cartUuid: string | undefined): Promise<TrackRow[] | null> {
    const { cartPagination, selectedCartUuid, selectedCart } = this.state
    if (!selectedCart || selectedCartUuid !== cartUuid) return Promise.resolve(null)
    if (this.cartPageRequest) return this.cartPageRequest
    if (!cartPagination || cartPagination.loadingMore) return Promise.resolve(null)
    if (cartPagination.offset + cartPagination.count >= cartPagination.total) return Promise.resolve(null)
    this.cartPageRequest = this.appendCartPage(cartUuid).finally(() => {
      this.cartPageRequest = null
    })
    return this.cartPageRequest
  }

  async appendCartPage(selectedCartUuid: string | undefined): Promise<TrackRow[] | null> {
    const { cartPagination } = this.state as AppState & { cartPagination: CartPagination }
    try {
      this.setState({ cartPagination: { ...cartPagination, loadingMore: true } })
      const generation = this.cartTracksGeneration
      // The rows still loaded: review decisions take rows out of a review tab, and the server's filtered list
      // shrinks with them.
      const nextOffset = cartPagination.offset + cartPagination.count
      const response = await this.fetchCartPage(selectedCartUuid, nextOffset, this.state.cartReview)
      // Another cart was selected (or this one reloaded) meanwhile: the page belongs to a list no longer on screen
      if (this.state.selectedCartUuid !== selectedCartUuid || this.cartTracksGeneration !== generation) {
        return null
      }
      const { cart, page } = response
      const { cartReview, tracks: pageTracks } = this.cartReviewFromResponse(response)
      const carts = this.state.carts.slice()
      const cartIndex = carts.findIndex(({ uuid }) => uuid === selectedCartUuid)
      // Tracks added to the cart since the last page shift the offsets, so a page can repeat rows already listed
      const existingTracks = (cartIndex !== -1 ? carts[cartIndex].tracks : this.state.selectedCart!.tracks) || []
      const listedIds = new Set(existingTracks.map(({ id }) => id))
      const appendedTracks = pageTracks.filter(({ id }) => !listedIds.has(id))
      if (cartIndex !== -1) {
        carts[cartIndex] = { ...carts[cartIndex], ...cart, tracks: deduplicateTracks(existingTracks, pageTracks) }
      }
      const updatedSelectedCart = cartIndex !== -1 ? carts[cartIndex] : this.state.selectedCart
      // React applies a state update made outside its event handlers at its next render: until then this.state still
      // holds the page loading, and a call right after this one would find nothing to load.
      await this.applyState({
        carts,
        selectedCart: updatedSelectedCart,
        cartReview,
        cartPagination: {
          offset: 0,
          count: this.state.cartPagination!.count + pageTracks.length,
          total: page.total - (response.tracks.length - pageTracks.length),
          loadingMore: false,
        },
      })
      return response.tracks.length ? appendedTracks : null
    } catch (e) {
      console.error('Loading more cart tracks failed', e)
      if (this.state.cartPagination) {
        await this.applyState({ cartPagination: { ...this.state.cartPagination, loadingMore: false } })
      }
      return null
    }
  }

  // setState that resolves once the update is in this.state.
  applyState(update: Partial<AppState>): Promise<void> {
    return new Promise((resolve) => this.setState(update as AppState, resolve))
  }

  // One page of a cart, narrowed to the review tab and store tab when the cart is under review.
  fetchCartPage(cartUuid: string | undefined, offset: number, cartReview: CartReview): Promise<CartDetailsResponse> {
    return requestJSONwithCredentials<CartDetailsResponse>({
      path: `/carts/${cartUuid}?offset=${offset}&limit=${CART_TRACKS_PAGE_SIZE}${reviewQuery(cartReview)}`,
      stores: reviewRequestStores(cartReview),
    })
  }

  // The review view and the rows to show after a cart page arrived. Decisions made here win over the page's rows.
  cartReviewFromResponse(
    response: CartDetailsResponse,
    base: CartReview = this.state.cartReview,
  ): { cartReview: CartReview; tracks: Track[] } {
    const review = response.cart.review
    if (!review) return { cartReview: { ...base, available: false, enabled: false }, tracks: response.tracks }
    const cartReview: CartReview = {
      ...base,
      cartUuid: response.cart.uuid,
      cartId: response.cart.id,
      available: true,
      enabled: review.enabled,
      counts: review.counts,
      storeCounts: review.storeCounts,
      states: { ...base.states, ...reviewStatesOf(response.tracks), ...base.localStates },
    }
    const tracks = review.enabled
      ? applyLocalDecisions(response.tracks, base.localStates, base.reviewFilter)
      : response.tracks
    return { cartReview, tracks }
  }

  async updateStatesFromServer() {
    await Promise.all([
      this.updateTracks(),
      this.updateCarts(),
      this.updateScoreWeights(),
      this.updateFollows(),
      this.updateNotifications(),
      this.updateSettings(),
      this.updateUserDetails(),
    ])
  }

  async componentWillUnmount() {
    window.removeEventListener('error', this.windowErrorHandler)
    window.removeEventListener('unhandledrejection', this.unhandledRejectionHandler)
    unsubscribe(events.SEARCH, this.searchEventHandler as unknown as EventListener)
    clearInterval(this.unreadCountTimer)
    window.removeEventListener('focus', this.refreshUnreadNotificationCountHandler as () => Promise<void>)
  }

  async refreshUnreadNotificationCount() {
    if (!this.state.loggedIn || this.state.mode !== 'app' || document.visibilityState === 'hidden') return
    try {
      this.setState({ unreadNotificationCount: await loadUnreadNotificationCount() })
    } catch (e) {
      console.error('Failed to refresh the unread notification count', e)
    }
  }

  startUnreadNotificationCountPolling() {
    this.refreshUnreadNotificationCountHandler = () => this.refreshUnreadNotificationCount()
    this.unreadCountTimer = setInterval(this.refreshUnreadNotificationCountHandler, UNREAD_COUNT_POLL_MS)
    window.addEventListener('focus', this.refreshUnreadNotificationCountHandler)
    this.refreshUnreadNotificationCount()
  }

  async componentDidMount() {
    window.addEventListener('error', this.windowErrorHandler)
    window.addEventListener('unhandledrejection', this.unhandledRejectionHandler)
    subscribe(events.SEARCH, this.searchEventHandler as unknown as EventListener)
    this.syncStateWithLocation()

    const pathParts = location.pathname.slice(1).split('/')
    const isCartPath = pathParts[0] === 'carts'
    let sharedStates: { initialPosition: number | undefined } | undefined
    let cartSelectPromise: Promise<unknown> = Promise.resolve()

    const storeFetchPromise = requestJSONwithCredentials<StoreDetails[]>({
      path: `/stores`,
    })

    if (isCartPath && pathParts.length > 1 && pathParts[1] !== '') {
      const cartUuid = pathParts[1]
      // TODO: this causes a race condition with the initial cart fetch causing only the selected cart to be visible in the UI
      cartSelectPromise = this.selectCart(cartUuid)

      const initialPosition = parseInt(location.hash.substring(1)) || undefined
      sharedStates = { initialPosition }
    }

    try {
      const [stores] = await Promise.all([storeFetchPromise, cartSelectPromise, this.updateStatesFromServer()])
      if (stores.length === 1) {
        document.title = `Fomo Player - ${stores[0].storeName}`
      }

      // The poll checks loggedIn, so it starts once the state is applied
      this.setState({ loggedIn: true, mode: 'app', stores, ...sharedStates }, () =>
        this.startUnreadNotificationCountPolling(),
      )

      // The address already names this search: replacing it keeps Back leading to the page before.
      const initialSearch = searchFromLocation(window.location)
      if (initialSearch) {
        await this.search(initialSearch.searchTerms, initialSearch.filters, false, { history: 'replace' })
      }
    } catch (e) {
      if ((e as { response?: Response }).response?.status === 401 && isCartPath) {
        const stores = await storeFetchPromise
        this.setState({ mode: 'list', stores, ...sharedStates })
      } else {
        console.error(e)
      }
      this.setState({
        loggedIn: false,
      })
    } finally {
      this.setState({ loading: false })
    }
  }

  componentDidUpdate() {
    this.syncStateWithLocation()
  }

  // The address is the search: Back, Forward and links show the search their address names (see
  // showSearchFromHistory), and an address without one empties the search bar.
  syncStateWithLocation(location: { pathname: string; search: string } = window.location) {
    const { pathname, search } = location
    const locationSignature = `${pathname}${search}`
    if (locationSignature === this.lastLocationSignature) return
    this.lastLocationSignature = locationSignature

    const target = searchFromLocation(location)
    if (target) {
      if (target.key !== this.shownSearch?.key) this.showSearchFromHistory(target)
      return
    }

    const pathParts = pathname.slice(1).split('/')
    const nextState: Partial<AppState> = {}
    let shouldSetState = false

    if (this.shownSearch || this.state.searchTerms.length > 0) {
      this.saveShownSearch()
      this.shownSearch = null
      // A search still running would otherwise show its results on the page left for
      this.searchRequestId = (this.searchRequestId || 0) + 1
      nextState.searchTerms = []
      nextState.searchInProgress = false
      nextState.searchBarResetCount = this.state.searchBarResetCount + 1
      shouldSetState = true
    }

    const nextListState = pathParts[0] === 'tracks' ? pathParts[1] || 'new' : pathParts[0]
    if (nextListState && nextListState !== this.state.listState && nextListState !== 'search') {
      nextState.listState = nextListState
      shouldSetState = true
    }

    if (nextListState === 'carts') {
      const selectedCartUuid = pathParts[1]
      const selectedCart = this.state.carts?.find(({ uuid }) => uuid === selectedCartUuid)
      if (
        selectedCartUuid &&
        (this.state.selectedCartUuid !== selectedCartUuid || this.state.selectedCart !== selectedCart)
      ) {
        nextState.selectedCartUuid = selectedCartUuid
        nextState.selectedCart = selectedCart
        shouldSetState = true
      }
    }

    if (shouldSetState) {
      this.setState(nextState as AppState)
    }
  }

  async onLoginDone() {
    this.setState({ loggedIn: true })
    await this.updateStatesFromServer()
  }

  onLogoutDone() {
    this.setState({ loggedIn: false, tracksData: defaultTracksData })
  }

  async updateCarts() {
    const carts = await requestJSONwithCredentials<CartRecord[]>({
      path: `/me/carts`,
    })
    // `/me/carts` lists carts without their tracks: keep the loaded ones, or the cart on screen (and the play queue
    // stepping through it) would empty
    const visibleCarts = mergeCartListPreservingTracks(
      this.state.carts,
      carts.filter(({ deleted }) => !deleted),
    )
    const selectedCartUuid = this.state.selectedCartUuid || visibleCarts[0]?.uuid
    const selectedCart = selectedCartUuid ? visibleCarts.find(({ uuid }) => uuid === selectedCartUuid) : undefined

    this.setState({
      carts: visibleCarts,
      selectedCartUuid,
      selectedCart,
    })
  }

  async updateScoreWeights() {
    const scoreWeights = await requestJSONwithCredentials<ScoreWeight[]>({
      path: '/me/score-weights',
    })
    this.setState({ scoreWeights })
  }

  async addToCart(cartId: number, trackId: number | string) {
    const cartDetails = cartRecord(
      await requestJSONwithCredentials<CartDetailsResponse>({
        path: `/me/carts/${cartId}/tracks`,
        method: 'PATCH',
        body: [{ op: 'add', trackId }],
      }),
    )

    this.applyCartMutation(cartDetails, { trackId, cartId, op: 'add' })
  }

  async removeFromCart(cartId: number, trackId: number | string) {
    const cartDetails = cartRecord(
      await requestJSONwithCredentials<CartDetailsResponse>({
        path: `/me/carts/${cartId}/tracks`,
        method: 'PATCH',
        body: [{ op: 'remove', trackId }],
      }),
    )

    this.applyCartMutation(cartDetails, { trackId, cartId, op: 'remove' })
  }

  applyCartMutation(
    cartDetails: CartRecord,
    { trackId, cartId, op }: { trackId: number | string; cartId: number; op: 'add' | 'remove' },
  ) {
    const trackSlices = this.state.tracksData.tracks
    const cartUuid =
      cartDetails && cartDetails.uuid
        ? cartDetails.uuid
        : (this.state.carts.find((c) => c.id === cartId) || ({} as Partial<CartRecord>)).uuid
    const patched = patchTrackCartMembership(
      {
        new: trackSlices.new,
        heard: trackSlices.heard,
        recentlyAdded: trackSlices.recentlyAdded,
        searchResults: this.state.searchResults,
        selectedCartTracks: this.state.selectedCart && this.state.selectedCart.tracks,
      },
      trackId,
      cartUuid,
      op,
    )

    const cartIndex = this.state.carts.findIndex(R.propEq(cartDetails.id, 'id'))
    const partialState: Partial<AppState> = {}

    if (cartIndex !== -1) {
      const existingCart = this.state.carts[cartIndex]
      const isSelectedCart = Boolean(this.state.selectedCart && this.state.selectedCart.id === cartDetails.id)
      const existingTracksForMerge = isSelectedCart ? patched.selectedCartTracks : existingCart.tracks
      const merged = mergeCartDetailsPreservingTracks(
        { ...existingCart, tracks: existingTracksForMerge },
        cartDetails,
        {
          addedTrackId: op === 'add' ? trackId : undefined,
          removedTrackId: op === 'remove' ? trackId : undefined,
          // The cart on screen keeps listing a removed track, its button switched to add, until the cart reloads
          keepRemovedRow: isSelectedCart,
        },
      )
      const clonedCarts = this.state.carts.slice()
      clonedCarts[cartIndex] = merged
      partialState.carts = clonedCarts
      if (this.state.selectedCart && this.state.selectedCart.id === merged.id) {
        partialState.selectedCart = merged
        if (this.state.cartPagination) {
          const total =
            merged.trackCount != null ? merged.trackCount : this.state.cartPagination.total + (op === 'add' ? 1 : -1)
          const count = merged.tracks
            ? loadedCartTrackCount(merged.tracks, merged.uuid)
            : this.state.cartPagination.count
          partialState.cartPagination = { ...this.state.cartPagination, total, count }
        }
      }
    }

    // The rows of the cart on screen carry their own cart membership, which their cart menus show: a change to another
    // cart must reach them too, or the menu keeps showing the track in (or out of) that cart.
    const selectedCart = this.state.selectedCart
    if (selectedCart && selectedCart.id !== cartDetails.id && patched.selectedCartTracks !== selectedCart.tracks) {
      const withPatchedTracks = (cart: CartRecord): CartRecord => ({ ...cart, tracks: patched.selectedCartTracks })
      partialState.selectedCart = withPatchedTracks(selectedCart)
      partialState.carts = (partialState.carts || this.state.carts).map((cart) =>
        cart.id === selectedCart.id ? withPatchedTracks(cart) : cart,
      )
    }

    if (
      patched.new !== trackSlices.new ||
      patched.heard !== trackSlices.heard ||
      patched.recentlyAdded !== trackSlices.recentlyAdded
    ) {
      partialState.tracksData = {
        ...this.state.tracksData,
        tracks: { new: patched.new, heard: patched.heard, recentlyAdded: patched.recentlyAdded },
      }
    }
    if (patched.heard !== trackSlices.heard) partialState.heardTracks = patched.heard
    // The playing track may be in none of the lists above (e.g. played from Notifications), so patch it as well for
    // the player's cart button to show the change
    if (this.state.currentTrack && this.state.currentTrack.id === trackId) {
      partialState.currentTrack = patchTrackCarts(this.state.currentTrack, cartUuid, op)
    }
    if (patched.searchResults !== this.state.searchResults) partialState.searchResults = patched.searchResults
    this.searchViews.patchResults(
      (searchResults) => patchTrackCartMembership({ searchResults }, trackId, cartUuid, op).searchResults,
    )
    // Next steps through the snapshot once the list playback started from is off screen; in a cart under review it
    // steps over the tracks removed from the cart, so the snapshot's rows need the change as well.
    const playingFrom = this.state.playingFrom
    if (playingFrom?.tracks?.some((track) => track && track.id === trackId)) {
      const tracks = playingFrom.tracks.map((track) =>
        track && track.id === trackId ? patchTrackCarts(track, cartUuid, op) : track,
      )
      partialState.playingFrom = { ...playingFrom, tracks }
    }

    if (Object.keys(partialState).length > 0) this.setState(partialState as AppState)
  }

  async onMarkPurchased(trackId: number | string) {
    this.setState({ processingCart: true, processingTrack: trackId })
    try {
      await requestJSONwithCredentials({
        path: `/me/purchased/`,
        method: 'POST',
        body: [{ trackId }],
      })
      await requestWithCredentials({
        path: `/me/carts/`,
        method: 'PATCH',
        body: [{ op: 'remove', trackId }],
      })
      await Promise.all([this.updateTracks(), this.selectCart(this.state.selectedCartUuid)])
    } catch (e) {
      console.error(`Marking track as purchased failed: ${String(e)}`)
    }
    this.setState({ processingCart: false, processingTrack: null })
  }

  async updateFollows() {
    const [artists, labels] = await Promise.all([
      requestJSONwithCredentials<ArtistFollow[]>({
        path: `/me/follows/artists`,
      }),
      await requestJSONwithCredentials<LabelFollow[]>({
        path: `/me/follows/labels`,
      }),
    ])
    this.setState({ follows: { artists, labels } })
  }

  async requestNotificationUpdate(operations: NotificationOperation[]) {
    const notifications = await requestJSONwithCredentials<SearchNotification[]>({
      path: `/me/notifications`,
      method: 'PATCH',
      body: operations,
    })

    this.setState({ notifications })
  }

  async setStarred(type: string, followId: number | string, starred: boolean) {
    await requestWithCredentials({
      path: `/me/follows/${type}/${followId}`,
      method: 'PUT',
      body: {
        starred,
      },
    })

    await this.updateNotifications()
  }

  async updateNotifications() {
    this.setState({
      notifications: await requestJSONwithCredentials<SearchNotification[]>({ path: '/me/notifications' }),
    })
  }

  async updateTracks(append = false) {
    const { trackOffsets, listState, notHeardBefore } = this.state
    const notHeardBeforeParam = notHeardBefore ? `notHeardBefore=${encodeURIComponent(notHeardBefore)}` : ''

    if (append) {
      const list = USER_TRACK_LISTS[listState]
      if (!list) {
        this.setState({ loadingMore: false })
        return
      }
      const params = [
        `offset=${trackOffsets[listState as keyof AppState['trackOffsets']]}`,
        'limit=20',
        notHeardBeforeParam,
      ]
        .filter(Boolean)
        .join('&')
      const { tracks, page } = await requestJSONwithCredentials<UserTrackListResponse>({
        path: `/me/tracks/${list}?${params}`,
      })
      const existing = this.state.tracksData.tracks[list]
      const updatedTracks = deduplicateTracks(existing, tracks)
      this.setState({
        tracksData: {
          ...this.state.tracksData,
          tracks: { ...this.state.tracksData.tracks, [list]: updatedTracks },
        },
        ...(list === 'heard' ? { heardTracks: deduplicateTracks(this.state.heardTracks, tracks) } : {}),
        trackOffsets: { ...this.state.trackOffsets, [listState]: page.offset + tracks.length },
        pages: { ...this.state.pages, [listState]: page },
        loadingMore: false,
      } as Pick<AppState, 'tracksData' | 'trackOffsets' | 'pages' | 'loadingMore'>)
      return
    }

    const { lists, meta } = await requestJSONwithCredentials<UserTracksResponse>({
      path: `/me/tracks${notHeardBeforeParam ? `?${notHeardBeforeParam}` : ''}`,
    })
    if (meta.notHeardBefore && !this.state.notHeardBefore) {
      this.setState({ notHeardBefore: meta.notHeardBefore })
    }
    const tracks = R.map(R.prop('tracks'), lists) as unknown as TrackLists
    this.setState({
      tracksData: { tracks, meta: { newTracks: lists.new.page.total, totalTracks: meta.totalTracks } },
      heardTracks: tracks.heard,
      onboarding: tracks.new.length === 0 && tracks.heard.length === 0,
      trackOffsets: {
        new: lists.new.page.offset + tracks.new.length,
        heard: lists.heard.page.offset + tracks.heard.length,
        recent: lists.recentlyAdded.page.offset + tracks.recentlyAdded.length,
        search: this.state.trackOffsets.search,
      },
      pages: { ...this.state.pages, new: lists.new.page, heard: lists.heard.page, recent: lists.recentlyAdded.page },
    })
  }

  async markHeard(track: TrackRow) {
    if (this.state.listState === 'heard' || this.state.mode === 'list' || isSample(track)) {
      return
    }

    // TODO: if the tracks are always updated, the list refreshes -> problem?
    // await this.updateTracks()

    let updatedHeardTracks = this.state.heardTracks
    const updatedTrack = R.assoc('heard', new Date().toISOString(), track) as UserListTrack
    const playedTrackIndex = this.state.heardTracks.findIndex(R.propEq(track.id, 'id'))
    if (playedTrackIndex !== -1) {
      updatedHeardTracks.splice(playedTrackIndex, 1)
    } else {
      // TODO: Probably safer to not store the count, but instead calculate it from the array length
      // TODO(types): listenedTracks is never initialised, so this count is NaN
      this.setState({ listenedTracks: (this.state.listenedTracks as number) + 1 })
    }

    updatedHeardTracks = R.prepend(updatedTrack, updatedHeardTracks)
    this.setState({ heardTracks: updatedHeardTracks })

    // TODO: do this in the background? Although this should not block the UI either
    await requestWithCredentials({
      path: `/me/tracks/${track.id}`,
      method: 'POST',
      body: { heard: true },
    })
    // Hearing a track reads its notifications
    this.refreshUnreadNotificationCount()
  }

  // Toggle a track's heard state (used by the mobile swipe gesture). Unlike
  // markHeard this can also clear the heard flag, and it keeps the displayed
  // lists in sync so the change (e.g. the "new" indicator) is reflected
  // immediately and the gesture can be repeated to undo it.
  async setHeard(track: TrackRow | null | undefined, heard: boolean) {
    if (!track || this.state.mode === 'list') {
      return
    }

    const heardAt = heard ? new Date().toISOString() : null
    const { tracksData, heardTracks } = this.state
    // heardTracks ids can be strings while list ids are numbers (see
    // mergeHeardStatus' parseInt), so compare on a normalised id.
    const sameTrack = (t: TrackRow) => String(t.id) === String(track.id)
    const wasInHeard = heardTracks.some(sameTrack)

    const updateHeardInList = <T extends TrackRow>(list: T[] | undefined): T[] =>
      (list || []).map((t) => (sameTrack(t) ? { ...t, heard: heardAt } : t))

    let updatedHeardTracks = heardTracks.filter((t) => !sameTrack(t))
    if (heard) {
      updatedHeardTracks = R.prepend({ ...track, heard: heardAt } as UserListTrack, updatedHeardTracks)
    }

    const listenedDelta = heard ? (wasInHeard ? 0 : 1) : wasInHeard ? -1 : 0

    this.setState({
      heardTracks: updatedHeardTracks,
      // TODO(types): listenedTracks is never initialised, so this count is NaN
      listenedTracks: (this.state.listenedTracks as number) + listenedDelta,
      tracksData: {
        ...tracksData,
        tracks: {
          ...tracksData.tracks,
          new: updateHeardInList(tracksData.tracks.new),
          heard: updateHeardInList(tracksData.tracks.heard),
          recentlyAdded: updateHeardInList(tracksData.tracks.recentlyAdded),
        },
      },
    })

    await requestWithCredentials({
      path: `/me/tracks/${track.id}`,
      method: 'POST',
      body: { heard },
    })
  }

  async updateEmail(email: string) {
    await requestWithCredentials({
      path: `/me/settings`,
      method: 'POST',
      body: { email },
    })
    await this.updateSettings()
  }

  async createCart(cartName: string) {
    return await requestJSONwithCredentials<Cart>({
      path: `/me/carts`,
      method: 'POST',
      body: { name: cartName },
    })
  }

  async updateSettings() {
    const userSettings = await requestJSONwithCredentials<UserSettings>({
      path: `/me/settings`,
    })
    this.setState({ userSettings })
  }

  async updateUserDetails() {
    try {
      const { isAdmin } = await requestJSONwithCredentials<UserCapabilities>({ path: `/me` })
      this.setState({ isAdmin })
    } catch (e) {
      console.error('Failed to fetch user details', e)
    }
  }

  onOnboardingButtonClicked() {
    this.setState({
      onboarding: !this.state.onboarding,
    })
  }

  setFollowPopupOpen(open: boolean) {
    this.setState({ followPopupOpen: open })
  }

  openFollowPopup(track: TrackRow) {
    this.setState({ followPopupTrack: track })
    this.setFollowPopupOpen(true)
  }

  setIgnorePopupOpen(open: boolean) {
    this.setState({ ignorePopupOpen: open })
  }

  openIgnorePopup(track: TrackRow) {
    this.setState({ ignorePopupTrack: track })
    this.setIgnorePopupOpen(true)
  }

  closePopups() {
    this.setFollowPopupOpen(false)
    this.setIgnorePopupOpen(false)
    this.setKeyboardShortcutsPopupOpen(false)
  }

  openKeyboardShortcutsPopup() {
    this.setKeyboardShortcutsPopupOpen(true)
  }

  setKeyboardShortcutsPopupOpen(open: boolean) {
    this.setState({ keyboardShortcutsPopupOpen: open })
  }

  async handleCartButtonClick(trackId: number | string, cartId: number, inCart: boolean) {
    if (inCart) {
      this.setState({ processingCart: true, processingTrack: trackId })
      try {
        await this.removeFromCart(cartId, trackId)
      } catch (e) {
        console.error('Error while removing from cart', e)
      } finally {
        this.setState({ processingCart: false, processingTrack: null })
      }
    } else {
      this.setState({ processingCart: true, processingTrack: trackId })
      try {
        await this.addToCart(cartId, trackId)
      } catch (e) {
        console.error('Error while adding to cart', e)
      } finally {
        this.setState({ processingCart: false, processingTrack: null })
      }
    }
  }

  async handleCreateCartClick(cartName: string) {
    try {
      this.setState({ processingCart: true })
      const res = await this.createCart(cartName)
      this.setState({ newCartName: '' })
      await this.updateCarts()
      return res
    } catch (e) {
      console.error('Error while creating new cart', e)
    } finally {
      this.setState({ processingCart: false })
    }
  }

  async handleToggleNotificationClick(
    searchTerms: SearchTerm[],
    subscribe: boolean,
    storeNames: string[] | undefined = undefined,
  ) {
    let operations: NotificationOperation[] = []
    try {
      const searchString = searchTermsToString(searchTerms)
      if (storeNames === undefined) {
        if (subscribe) {
          operations = operations.concat(
            this.state.stores.map(({ storeName }) => ({
              op: 'add',
              storeName,
              text: searchString,
            })),
          )
        } else {
          operations = operations.concat(
            this.state.stores.map(({ storeName }) => ({ op: 'remove', storeName, text: searchString })),
          )
        }
      } else {
        storeNames.forEach((storeName) => {
          operations.push({ op: subscribe ? 'add' : 'remove', storeName, text: searchString })
        })
      }

      await this.requestNotificationUpdate(operations)
    } finally {
      this.setState({ modifyingNotification: false })
    }
  }

  addEntityToSearch(entityType: string, entityId: number | string, entityName?: string, append = false) {
    const baseSearchTerms = append ? this.state.searchTerms || [] : []
    const newSearchTerms = addEntityTerm(baseSearchTerms, entityType, entityId, entityName)
    if (!append) return this.replaceSearch(newSearchTerms, this.state.searchFilters)
    this.setState({ searchTerms: newSearchTerms })
    return this.search(newSearchTerms, this.state.searchFilters)
  }

  // Starts a search that replaces the current one from outside the search bar ("Find similar", an artist or label
  // link, a URL): the bar then shows exactly these terms, without the words typed for the previous search. The terms
  // and the reset go in one state update, so the bar never resets to the previous terms.
  replaceSearch(searchTerms: SearchTerm[], filters: SearchFiltersState) {
    this.setState({ searchTerms, searchBarResetCount: this.state.searchBarResetCount + 1 })
    return this.search(searchTerms, filters)
  }

  // Keeps the search on screen, as the user leaves it, for Back and Forward to show again (see searchHistory.ts).
  saveShownSearch() {
    const shown = this.shownSearch
    if (!shown?.loaded || this.state.listState !== 'search') return
    this.searchViews.set(shown.key, {
      searchTerms: shown.searchTerms,
      searchResults: this.state.searchResults,
      searchError: this.state.searchError,
      cartSearch: this.state.cartSearch,
      page: this.state.pages.search,
      offset: this.state.trackOffsets.search,
    })
  }

  // Back, Forward or a link landed on a search address: its terms replace the search bar's at once, and its results
  // too when it was shown before in this page load; otherwise it is searched without adding a history entry.
  showSearchFromHistory({
    key,
    searchTerms,
    filters,
  }: {
    key: string
    searchTerms: SearchTerm[]
    filters: SearchFiltersState
  }) {
    const view = this.searchViews.get(key)
    const reset = { searchFilters: filters, searchBarResetCount: this.state.searchBarResetCount + 1 }
    if (!view) {
      this.setState(reset)
      this.search(searchTerms, filters, false, { history: 'none' })
      return
    }
    this.saveShownSearch()
    this.shownSearch = { key, searchTerms: view.searchTerms, loaded: true }
    // The results of a search still running belong to the page left
    this.searchRequestId = (this.searchRequestId || 0) + 1
    this.setState({
      ...reset,
      listState: 'search',
      searchTerms: view.searchTerms,
      searchResults: view.searchResults,
      searchError: view.searchError,
      cartSearch: view.cartSearch,
      searchInProgress: false,
      loadingMore: false,
      pages: { ...this.state.pages, search: view.page as Page },
      trackOffsets: { ...this.state.trackOffsets, search: view.offset },
    })
  }

  // `history`: how the search's address goes into the browser history, see writeSearchAddress.
  async search(
    searchTerms: SearchTerm[],
    filters: SearchFiltersState = {},
    append = false,
    { history = 'push' }: { history?: SearchAddressMode } = {},
  ) {
    const { sort = '-released', limit = 100, addedSince = null, onlyNew = null, newArtistsOnly = null } = filters

    const query = searchTermsToQueryString(searchTerms)
    if (query === '') return
    const cartTerm = findCartSearchTerm(searchTerms)
    if (cartTerm) {
      if (!append) await this.startCartSearch(searchTerms, cartTerm, filters, { history })
      return
    }
    if (this.state.cartSearch) this.setState({ cartSearch: null })
    // Only the newest search (this or a cart search) may update the list.
    const requestId = (this.searchRequestId = (this.searchRequestId || 0) + 1)
    const { trackOffsets } = this.state
    const offset = append ? trackOffsets.search : 0
    const names = entityNamesToUrlParam(searchTerms)
    const parameters = `q=${encodeURIComponent(query)}${names ? `&names=${encodeURIComponent(names)}` : ''}&sort=${sort || ''}&addedSince=${addedSince || ''}&onlyNew=${onlyNew || ''}${newArtistsOnly ? '&newArtistsOnly=true' : ''}&limit=${limit || ''}&offset=${offset}`
    const shown = append ? this.shownSearch : { key: searchKeyOf(parameters), searchTerms, loaded: false }
    // The address first: the state update below re-renders, and the app then reads the address
    if (!append) {
      this.saveShownSearch()
      this.shownSearch = shown
      writeSearchAddress(`/search?${parameters}`, history)
    }
    if (!append) {
      this.setState({
        listState: 'search',
        searchInProgress: true,
        searchError: undefined,
        searchTerms,
        // The filters of the search on screen: the next page and the filter checkboxes read them.
        searchFilters: filters,
        trackOffsets: { ...trackOffsets, search: 0 },
      })
    } else {
      this.setState({ loadingMore: true })
    }
    try {
      const { tracks: searchResults, page } = await (
        await requestWithCredentials({
          path: `/tracks?${parameters}`,
        })
      ).json()
      if (requestId !== this.searchRequestId) {
        if (append) this.setState({ loadingMore: false })
        return undefined
      }
      if (append) {
        const existingSearchResults = this.state.searchResults
        const uniqueSearchResults = deduplicateTracks(existingSearchResults, searchResults)
        this.setState({
          searchResults: uniqueSearchResults,
          trackOffsets: { ...this.state.trackOffsets, search: page.offset + searchResults.length },
          pages: { ...this.state.pages, search: page },
          loadingMore: false,
        })
      } else {
        this.setState({
          searchResults,
          searchError: undefined,
          trackOffsets: { ...this.state.trackOffsets, search: page.offset + searchResults.length },
          pages: { ...this.state.pages, search: page },
        })
        if (shown) shown.loaded = true
      }
      return undefined
    } catch (e) {
      if (requestId !== this.searchRequestId) {
        if (append) this.setState({ loadingMore: false })
        return undefined
      }
      console.error('Search failed', e)
      this.setState({ searchError: 'Search failed, please try again.', loadingMore: false })
    } finally {
      if (!append && requestId === this.searchRequestId) {
        this.setState({ searchInProgress: false })
      }
    }
  }

  // Cart similarity search: the cart is split into groups of similar tracks and each group is searched separately.
  // It runs through the track search like any other query, so the other search terms (text, artist, label, …) filter
  // the results. The settings below live only in this browser session; "Not this" tracks are sent with every request
  // and never stored on the server.
  async startCartSearch(
    searchTerms: SearchTerm[],
    cartTerm: SearchTerm,
    filters: SearchFiltersState = {},
    { history = 'push' }: { history?: SearchAddressMode } = {},
  ) {
    const cart = this.state.carts.find(({ uuid }) => uuid === cartTerm.id)
    const name = cartTerm.name || cart?.name
    const terms = searchTerms.map((term) => (term === cartTerm && name ? { ...term, name } : term))
    const query = searchTermsToQueryString(terms)
    const names = entityNamesToUrlParam(terms)
    const parameters = `q=${encodeURIComponent(query)}${names ? `&names=${encodeURIComponent(names)}` : ''}`
    this.saveShownSearch()
    this.shownSearch = { key: searchKeyOf(parameters), searchTerms: terms, loaded: false }
    writeSearchAddress(`/search?${parameters}`, history)
    const cartSearch: CartSearch = {
      uuid: cartTerm.id,
      name,
      query,
      addedSince: filters.addedSince || null,
      k: null,
      newArtistsOnly: false,
      onlyNew: true,
      misses: [],
      chip: 'all',
      mapOpen: false,
      saved: [],
      result: null,
      toast: '',
    }
    this.setState({ listState: 'search', searchTerms: terms, searchError: undefined, searchResults: [], cartSearch })
    await this.fetchCartSearch(cartSearch)
  }

  visibleCartSearchResults(cartSearch: CartSearch): SearchTrack[] {
    const tracks = cartSearch?.result?.tracks || []
    const missed = new Set(cartSearch.misses.map(({ id }) => id))
    return tracks.filter(
      (track) => !missed.has(track.id) && (cartSearch.chip === 'all' || track.cartSearch?.group === cartSearch.chip),
    )
  }

  async fetchCartSearch(cartSearch: CartSearch) {
    const requestId = (this.searchRequestId = (this.searchRequestId || 0) + 1)
    const shown = this.shownSearch
    const params = new URLSearchParams({ q: cartSearch.query })
    if (cartSearch.k !== null && cartSearch.k !== undefined) params.set('k', String(cartSearch.k))
    if (cartSearch.newArtistsOnly) params.set('newArtistsOnly', 'true')
    params.set('onlyNew', cartSearch.onlyNew ? 'true' : 'false')
    if (cartSearch.misses.length > 0) params.set('misses', cartSearch.misses.map(({ id }) => id).join(','))
    if (cartSearch.addedSince) params.set('addedSince', cartSearch.addedSince)
    this.setState({ searchInProgress: true, searchError: undefined })
    try {
      const { tracks, page, meta } = await requestJSONwithCredentials({ path: `/tracks?${params.toString()}` })
      if (requestId !== this.searchRequestId) return
      const result = meta.cartSearch
        ? { ...meta.cartSearch, tracks }
        : { ...emptyCartSearchResult, tracks, reason: 'Cart not found.' }
      const next = { ...this.state.cartSearch, ...cartSearch, result, k: result.k }
      if (next.chip !== 'all' && next.chip >= result.groups.length) next.chip = 'all'
      this.setState({
        cartSearch: next,
        searchResults: this.visibleCartSearchResults(next),
        searchError: result.reason,
        trackOffsets: { ...this.state.trackOffsets, search: page.offset + tracks.length },
        pages: { ...this.state.pages, search: page },
      })
      if (shown) shown.loaded = true
    } catch (e) {
      if (requestId !== this.searchRequestId) return
      console.error('Cart search failed', e)
      this.setState({ searchError: 'Search failed, please try again.' })
    } finally {
      if (requestId === this.searchRequestId) this.setState({ searchInProgress: false })
    }
  }

  // Changes that only affect what is shown (chip, map) are applied locally; the rest re-run the search.
  async updateCartSearch(changes: Partial<CartSearch>) {
    const current = this.state.cartSearch
    if (!current) return
    const next = { ...current, ...changes }
    if ('k' in changes && changes.k !== current.k) next.chip = 'all'
    const refetch = ['k', 'newArtistsOnly', 'onlyNew', 'misses'].some(
      (key) => key in changes && changes[key as keyof CartSearch] !== current[key as keyof CartSearch],
    )
    this.setState({ cartSearch: next, searchResults: this.visibleCartSearchResults(next) })
    if (refetch) await this.fetchCartSearch(next)
  }

  async markCartSearchMiss(track: SearchTrack) {
    const current = this.state.cartSearch
    if (!current || current.misses.some(({ id }) => id === track.id)) return
    const label = `${(track.artists || []).map(({ name }) => name)[0] || ''} – ${track.title}`
    await this.updateCartSearch({
      misses: [...current.misses, { id: track.id, label }],
      toast: `Hidden ${label} and pushed the search away from it.`,
    })
  }

  async saveCartSearchGroup(groupIndex: number, cartName: string) {
    const current = this.state.cartSearch
    const group = current?.result?.groups?.[groupIndex]
    if (!group || !cartName) return
    const trackIds = current.result!.map.members.filter((m) => m.group === groupIndex).map(({ trackId }) => trackId)
    await requestJSONwithCredentials({
      path: `/me/carts`,
      method: 'POST',
      body: { name: cartName, tracks: trackIds.map((trackId) => ({ trackId })) },
    })
    await this.updateCarts()
    const latest = this.state.cartSearch
    if (latest) {
      this.setState({
        cartSearch: {
          ...latest,
          saved: [...latest.saved, { k: latest.k, group: groupIndex, name: cartName }],
          toast: `Created cart “${cartName}” with ${trackIds.length} tracks.`,
        },
      })
    }
  }

  // The filter checkboxes of the track similarity search (track:~) on screen, or null when another list is shown.
  similarTrackSearchFilters() {
    const { listState, cartSearch, searchTerms, searchFilters } = this.state
    if (listState !== 'search' || cartSearch || !(searchTerms || []).some((t) => t.type === 'track' && t.similar)) {
      return null
    }
    const isOn = (value: unknown) => value === true || value === 'true'
    return { onlyNew: isOn(searchFilters?.onlyNew), newArtistsOnly: isOn(searchFilters?.newArtistsOnly) }
  }

  // Unheard only and New artists only of a track similarity search (track:~): searched again at once, replacing the
  // address, so Back does not step through the checkbox changes.
  updateSimilarSearchFilters(changes: { onlyNew?: boolean; newArtistsOnly?: boolean }) {
    const flag = (value: unknown) => (value ? 'true' : '')
    const filters = { ...this.state.searchFilters }
    if ('onlyNew' in changes) filters.onlyNew = flag(changes.onlyNew)
    if ('newArtistsOnly' in changes) filters.newArtistsOnly = flag(changes.newArtistsOnly)
    return this.search(this.state.searchTerms, filters, false, { history: 'replace' })
  }

  // Starts a fresh cart search: whatever was in the search bar is cleared.
  findSimilarToCart(cart: { uuid?: string; name?: string } | null | undefined) {
    if (!cart?.uuid) return
    const term = { type: 'cart', value: `cart:~${cart.uuid}`, id: cart.uuid, similar: true, name: cart.name }
    this.replaceSearch([term], this.state.searchFilters)
  }

  logout = async () => {
    try {
      await requestWithCredentials({ path: logoutPath, method: 'POST' })
    } catch (e) {
      console.error('Logout failed', e)
    }
    this.onLogoutDone()
  }

  async triggerSearch() {
    return this.setSearch(this.state.searchTerms, true)
  }

  setSearch(_searchTerms: SearchTerm[], _triggerSearch = false) {}

  // TODO: change to POST {ignore: true} /me/labels/?
  async ignoreArtistsByLabels(artistId: number, labelIds: number[], ignore: boolean) {
    await requestWithCredentials({
      path: `/me/ignores/artists-on-labels`,
      method: ignore ? 'POST' : 'DELETE',
      body: { artistIds: [artistId], labelIds },
    })
  }

  async ignoreArtist(artistId: number) {
    await requestWithCredentials({
      path: `/me/ignores/artists`,
      method: 'POST',
      body: [artistId],
    })
  }

  async ignoreLabel(labelId: number) {
    await requestWithCredentials({
      path: `/me/ignores/labels`,
      method: 'POST',
      body: [labelId],
    })
  }

  async ignoreRelease(releaseId: number) {
    await requestWithCredentials({
      path: `/me/ignores/releases`,
      method: 'POST',
      body: [releaseId],
    })
  }

  // `reviewView` is the review view to load the cart with, when the caller just changed it (this.state may not have it
  // yet).
  async selectCart(selectedCartUuid: string | undefined, reviewView: CartReview = this.state.cartReview) {
    this.cartTracksGeneration = (this.cartTracksGeneration || 0) + 1
    // Reloading the cart under review keeps its tabs; another cart starts on its To review tab.
    const sameCart = reviewView.cartUuid === selectedCartUuid
    let requestedReview = sameCart ? reviewView : { ...emptyCartReview, cartUuid: selectedCartUuid }
    if (!sameCart) this.reviewDroppedRows = new Map()
    this.setState({ selectedCartUuid, fetchingCartDetails: true, cartPagination: null, cartReview: requestedReview })
    let response = await this.fetchCartPage(selectedCartUuid, 0, requestedReview)
    if (response.cart.review?.enabled && !isReviewing(requestedReview)) {
      // The cart was left in review (here or on another device): show its To review tab.
      requestedReview = { ...requestedReview, available: true, enabled: true }
      response = await this.fetchCartPage(selectedCartUuid, 0, requestedReview)
    }
    if (this.state.selectedCartUuid !== selectedCartUuid) return
    const { cartReview, tracks } = this.cartReviewFromResponse(response, requestedReview)
    const cartDetails = cartRecord({ ...response, tracks })
    let updatedCarts = this.state.carts.slice()
    let cartIndex = updatedCarts.findIndex(({ uuid }) => uuid === selectedCartUuid)
    if (cartIndex === -1) {
      cartIndex = updatedCarts.length
      updatedCarts.push(cartDetails)
    } else {
      updatedCarts[cartIndex] = cartDetails
    }

    this.setState({
      carts: updatedCarts,
      selectedCart: updatedCarts[cartIndex],
      fetchingCartDetails: false,
      cartReview,
      cartPagination: {
        offset: 0,
        count: tracks.length,
        total: response.page.total - (response.tracks.length - tracks.length),
        loadingMore: false,
      },
    })
    if (isReviewing(cartReview)) this.refreshAcceptedLinks(cartReview)
  }

  async setCartReviewEnabled(enabled: boolean) {
    const { cartReview } = this.state
    await requestWithCredentials({ path: `/me/carts/${cartReview.cartId}/review`, method: 'PUT', body: { enabled } })
    const next = { ...cartReview, enabled, reviewFilter: 'all', storeFocus: null }
    await this.selectCart(next.cartUuid, next)
  }

  async setCartReviewFilter(reviewFilter: string) {
    const next = { ...this.state.cartReview, reviewFilter }
    await this.selectCart(next.cartUuid, next)
  }

  async setCartStoreFocus(storeFocus: string | null) {
    const next = { ...this.state.cartReview, storeFocus }
    await this.selectCart(next.cartUuid, next)
  }

  // The accepted tracks' store links, loaded ahead so Open in <store> can open its tabs within the click. `cartReview`
  // is the review view just set, which this.state may not hold yet.
  async refreshAcceptedLinks(cartReview = this.state.cartReview) {
    if (!isReviewing(cartReview)) return
    const acceptedLinks = await requestJSONwithCredentials({
      path: `/me/carts/${cartReview.cartId}/accepted`,
      stores: reviewRequestStores(cartReview),
    })
    if (this.state.cartReview.cartUuid !== cartReview.cartUuid) return
    this.setState(({ cartReview: current }) => ({ cartReview: { ...current, acceptedLinks } }))
  }

  // Saves a track's review state in the cart under review and updates the counts and the list at once. A track that
  // no longer belongs in the selected tab leaves the list (and comes back in place if the decision is undone).
  // Resolves to the track's previous state.
  async decideCartTrack(trackId: number | string, state: ReviewState) {
    const { cartReview } = this.state
    if (!isReviewing(cartReview)) return undefined
    const previous = Object.prototype.hasOwnProperty.call(cartReview.states, trackId)
      ? cartReview.states[trackId]
      : null
    if (previous === state) return previous

    const current = this.state
    const partial: Partial<AppState> = {
      cartReview: {
        ...cartReview,
        states: { ...cartReview.states, [trackId]: state },
        localStates: { ...cartReview.localStates, [trackId]: state },
        counts: countsAfterDecision(cartReview.counts, previous, state),
      },
    }
    const selectedCart = current.selectedCart
    if (selectedCart?.uuid === cartReview.cartUuid) {
      const tracks = selectedCart!.tracks || []
      const index = tracks.findIndex(({ id }) => id === trackId)
      const fits = matchesReviewFilter(state, cartReview.reviewFilter)
      let updatedTracks = tracks
      let countChange = 0
      if (index !== -1 && fits) {
        updatedTracks = tracks.map((track) => (track.id === trackId ? { ...track, reviewState: state } : track))
      } else if (index !== -1) {
        this.reviewDroppedRows.set(trackId, { track: tracks[index], index })
        updatedTracks = tracks.filter(({ id }) => id !== trackId)
        countChange = -1
      } else if (fits && this.reviewDroppedRows.has(trackId)) {
        const dropped = this.reviewDroppedRows.get(trackId)!
        this.reviewDroppedRows.delete(trackId)
        updatedTracks = tracks.slice()
        updatedTracks.splice(Math.min(dropped.index, tracks.length), 0, { ...dropped.track, reviewState: state })
        countChange = 1
      }
      if (updatedTracks !== tracks) {
        const updatedCart = { ...selectedCart!, tracks: updatedTracks }
        partial.selectedCart = updatedCart
        partial.carts = current.carts.map((cart) => (cart.uuid === updatedCart.uuid ? updatedCart : cart))
        if (countChange && current.cartPagination) {
          partial.cartPagination = {
            ...current.cartPagination,
            count: current.cartPagination.count + countChange,
            total: current.cartPagination.total + countChange,
          }
        }
      }
    }
    this.setState(partial as AppState)

    try {
      const { counts } = await requestJSONwithCredentials<{ counts: CartReviewCounts }>({
        path: `/me/carts/${cartReview.cartId}/tracks/${trackId}/review`,
        method: 'PUT',
        body: { state },
        stores: reviewRequestStores(cartReview),
      })
      if (this.state.cartReview.cartUuid === cartReview.cartUuid) {
        this.setState(({ cartReview: current }) => ({ cartReview: { ...current, counts } }))
      }
      if (previous === 'accepted' || state === 'accepted') this.refreshAcceptedLinks()
    } catch (e) {
      console.error('Saving a review decision failed', e)
      this.setState(({ cartReview: current }) => {
        const { [trackId]: _, ...localStates } = current.localStates
        return { cartReview: { ...current, localStates } }
      })
      this.showNotice({ message: 'Saving the decision failed. The cart was reloaded.' })
      await this.selectCart(cartReview.cartUuid)
    }
    return previous
  }

  // Removes the cart's accepted or rejected tracks (within the store tab) or moves them to another cart:
  // `{ action: 'remove' }`, `{ action: 'move', targetCartId }` or `{ action: 'move', newCartName }`. The notice
  // offers Undo.
  async modifyReviewedTracks(state: 'accepted' | 'rejected', body: unknown) {
    const { cartReview } = this.state
    const stores = reviewRequestStores(cartReview)
    const result = await requestJSONwithCredentials({
      path: `/me/carts/${cartReview.cartId}/${state}`,
      method: 'POST',
      body,
      stores,
    })
    const reload = () => Promise.all([this.selectCart(cartReview.cartUuid), this.updateCarts()])
    this.showNotice({
      message: reviewedTracksNotice(state, result),
      onUndo: async () => {
        await requestWithCredentials({
          path: `/me/carts/${cartReview.cartId}/${state}/undo`,
          method: 'POST',
          body: result.undo,
        })
        await reload()
      },
    })
    await reload()
  }

  // Marks the accepted tracks (within the store tab) purchased, which also removes them from every cart that is not
  // a purchased cart, as marking one track purchased does.
  async markAcceptedPurchased() {
    const { cartReview } = this.state
    const trackIds = (cartReview.acceptedLinks || []).map(({ trackId }) => trackId)
    if (trackIds.length === 0) return
    await requestJSONwithCredentials({
      path: `/me/purchased/`,
      method: 'POST',
      body: trackIds.map((trackId) => ({ trackId })),
    })
    await requestWithCredentials({
      path: `/me/carts/`,
      method: 'PATCH',
      body: trackIds.map((trackId) => ({ op: 'remove', trackId })),
    })
    this.showNotice({
      message: `Marked ${trackIds.length} accepted ${trackIds.length === 1 ? 'track' : 'tracks'} purchased.`,
    })
    await Promise.all([this.selectCart(cartReview.cartUuid), this.updateCarts(), this.updateTracks()])
  }

  showErrorNotice({ message, offerReload = false }: ErrorNoticeRequest) {
    this.errorNoticeId = (this.errorNoticeId || 0) + 1
    const id = this.errorNoticeId
    this.setState(({ errorNotice }) => ({ errorNotice: mergeNotice(errorNotice, { message, offerReload }, id) }))
  }

  dismissErrorNotice(id?: number) {
    this.setState(({ errorNotice }) =>
      errorNotice && (id === undefined || errorNotice.id === id) ? { errorNotice: null } : null,
    )
  }

  showNotice({ message, onUndo }: { message: string; onUndo?: () => Promise<void> }) {
    this.noticeId = (this.noticeId || 0) + 1
    this.setState({ notice: { id: this.noticeId, message, onUndo } })
  }

  dismissNotice(id?: number) {
    this.setState(({ notice }) => (notice && (id === undefined || notice.id === id) ? { notice: null } : null))
  }

  // `playingFrom` ({ source, tracks }) is given when playback starts from a list; stepping within the queue keeps it.
  async setCurrentTrack(track: TrackRow, playingFrom?: PlayingFrom<TrackRow> | null) {
    const nextPlayingFrom = playingFrom === undefined ? this.state.playingFrom : playingFrom
    this.setState({ currentTrack: track, playingFrom: nextPlayingFrom })
    window.localStorage.setItem(
      'currentTrack',
      JSON.stringify({
        listState: this.state.listState,
        currentTrack: track,
        playingFromSource: nextPlayingFrom?.source ?? null,
      }),
    )
    document.title = `${trackArtistsAndTitleText(track)} - Fomo Player ${this.state.stores.length === 1 ? ` - ${this.state.stores[0].storeName}` : ''}`
  }

  async followStoreArtist(storeArtistId: string, storeArtistUrl: string, name: string, follow: boolean) {
    await requestWithCredentials({
      path: `/me/follows/artists/${follow ? '' : storeArtistId}`,
      method: follow ? 'POST' : 'DELETE',
      body: follow ? [{ url: storeArtistUrl, name }] : undefined,
    })

    await this.updateFollows()
  }

  async followStoreLabel(storeLabelId: string, storeLabelUrl: string, name: string, follow: boolean) {
    await requestWithCredentials({
      path: `/me/follows/labels/${follow ? '' : storeLabelId}`,
      method: follow ? 'POST' : 'DELETE',
      body: follow ? [{ url: storeLabelUrl, name }] : undefined,
    })

    await this.updateFollows()
  }

  async refreshListAndClosePopups() {
    // A follow or ignore can change what the searches left would show
    this.searchViews.clear()
    await this.updateTracks()
    this.closePopups()
  }

  render() {
    const errorNotice = <ErrorNotice notice={this.state.errorNotice} onDismiss={this.dismissErrorNotice} />
    const googleLoginPath = `${config.apiURL}/auth/login/google?returnPath=${encodeURIComponent(buildLoginReturnPath())}`

    return (
      <ErrorBoundary FallbackComponent={ErrorFallback} onError={reportRenderError}>
        <CrashTestRoot />
        <ErrorNoticeContext.Provider value={this.showErrorNotice}>
          <Root
            className={`${this.state.listState === 'search' ? 'search-expanded' : ''} ${
              this.state.isMobile ? 'mobile' : 'desktop'
            }`}
            style={{
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
              height: '100%',
              alignItems: 'stretch',
            }}
          >
            <Router history={browserHistory}>
              <LocationWatcher onLocationChange={this.syncStateWithLocation.bind(this)} />
              {!(this.state.loggedIn && !this.state.loading) && errorNotice}
              {this.state.loading ? (
                <div className="loading-overlay">
                  <div className="loading-message">{this.state.launchMessage.text}</div>
                  <div className="loading-emoji">{this.state.launchMessage.emoji}</div>
                </div>
              ) : !this.state.loggedIn ? (
                this.state.mode === 'list' ? (
                  <Player
                    mode="list"
                    initialPosition={this.state.initialPosition}
                    onSetCurrentTrack={this.setCurrentTrack.bind(this)}
                    carts={this.state.carts}
                    selectedCart={this.state.selectedCart}
                    tracks={this.state.carts.find(({ uuid }) => uuid === this.state.selectedCartUuid)?.tracks || []}
                    heardTracks={this.state.heardTracks}
                    stores={this.state.stores}
                    currentTrack={this.state.currentTrack}
                    isMobile={this.state.isMobile}
                    markHeard={this.markHeard.bind(this)}
                    style={{ display: 'flex' }}
                  />
                ) : (
                  <div style={{ background: '#333', width: '100%', height: '100%' }}>
                    <div style={{ paddingTop: '3rem', maxWidth: '60ch', margin: 'auto' }}>
                      <h1 style={{ marginTop: 0, textAlign: 'center' }}>
                        Fomo Player
                        <br />
                        <div style={{ fontSize: '50%', fontWeight: 300 }}>Never miss a beat!</div>
                      </h1>
                      <div style={{ padding: '2rem' }}>
                        <div style={{ textAlign: 'center' }}>
                          <Login
                            onLoginDone={this.onLoginDone.bind(this)}
                            onLogoutDone={this.onLogoutDone.bind(this)}
                            googleLoginPath={googleLoginPath}
                            logoutPath={logoutPath}
                          />
                        </div>
                        <br />
                        {process.env.NODE_ENV !== 'production' && (
                          <p style={{ margin: '2rem' }}>
                            <form
                              onSubmit={(e) => {
                                e.preventDefault()
                                return this.onLoginDone()
                              }}
                            >
                              <label className="text-input">
                                Username
                                <input name="username" value={'testuser'} />
                              </label>
                              <br />
                              <label>
                                Password
                                <input name="password" value={'testpwd'} />
                              </label>
                              <br />
                              <input
                                type={'submit'}
                                value={'Login'}
                                data-test-id={'form-login-button'}
                                className="button button-push_button login-button button-push_button-large button-push_button-primary"
                              />
                            </form>
                          </p>
                        )}
                        <div className="login-separator">Want to know more?</div>
                        <p>
                          Fomo Player is a service for keeping up with new releases from your favorite artists and
                          labels. The service prioritises releases based on your preferences and keeps track of tracks
                          you have already listened to, thus improving the efficiency of your music discovery.
                        </p>
                        <p style={{ textAlign: 'center', marginTop: '2rem' }}>
                          <a
                            href="https://github.com/gadgetmies/fomoplayer/wiki"
                            className={'button button-push_button button-push_button-large button-push_button-primary'}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Find out more on Github <FontAwesomeIcon icon={['fab', 'github']} />
                          </a>
                        </p>
                      </div>
                    </div>
                  </div>
                )
              ) : (
                <>
                  <RecoverableBoundary part="popups" label="A popup">
                    <Onboarding
                      newUser={this.state.tracksData.meta.totalTracks === 0}
                      active={this.state.onboarding}
                      onOnboardingEnd={() => {
                        this.setState({ onboarding: false })
                      }}
                    />
                    {this.state.follows ? (
                      <FollowPopup
                        open={this.state.followPopupOpen}
                        track={this.state.followPopupTrack}
                        follows={this.state.follows}
                        onCloseClicked={this.closePopups.bind(this)}
                        onFollowStoreArtist={this.followStoreArtist.bind(this)}
                        onFollowStoreLabel={this.followStoreLabel.bind(this)}
                        onRefreshAndCloseClicked={this.refreshListAndClosePopups.bind(this)}
                      />
                    ) : null}
                    <IgnorePopup
                      open={this.state.ignorePopupOpen}
                      track={this.state.ignorePopupTrack}
                      onCloseClicked={this.closePopups.bind(this)}
                      onIgnoreArtistOnLabels={this.ignoreArtistsByLabels.bind(this)}
                      onIgnoreArtist={this.ignoreArtist.bind(this)}
                      onIgnoreLabel={this.ignoreLabel.bind(this)}
                      onIgnoreRelease={this.ignoreRelease.bind(this)}
                      onRefreshAndCloseClicked={this.refreshListAndClosePopups.bind(this)}
                    />
                    <KeyboardShortcutsPopup
                      open={this.state.keyboardShortcutsPopupOpen}
                      mode={this.state.mode}
                      onCloseClicked={this.closePopups.bind(this)}
                    />
                  </RecoverableBoundary>
                  <RecoverableBoundary part="top-bar" label="The top bar">
                    <TopBar
                      unreadNotificationCount={this.state.unreadNotificationCount}
                      modifyingNotification={this.state.modifyingNotification}
                      emailVerified={this.state.userSettings.emailVerified}
                      triggerSearch={this.triggerSearch.bind(this)}
                      searchInProgress={this.state.searchInProgress}
                      searchActive={this.state.listState === 'search'}
                      onSearch={this.search.bind(this)}
                      onLogoutClicked={this.logout.bind(this)}
                      handleToggleNotificationClick={this.handleToggleNotificationClick.bind(this)}
                      listState={this.state.listState}
                      notifications={this.state.notifications}
                      searchTerms={this.state.searchTerms}
                      searchBarResetCount={this.state.searchBarResetCount}
                      searchFilters={this.state.searchFilters}
                      userSettings={this.state.userSettings}
                      isAdmin={this.state.isAdmin}
                      stores={this.state.stores}
                      carts={this.state.carts}
                      onSelectCart={this.selectCart.bind(this)}
                      onKeyboardShortcutsClicked={this.openKeyboardShortcutsPopup.bind(this)}
                      onOnboardingButtonClicked={this.onOnboardingButtonClicked.bind(this)}
                    />
                  </RecoverableBoundary>
                  {errorNotice}

                  <Route exact path="/">
                    <Redirect to="/tracks/new" />
                  </Route>
                  <Route exact path="/tracks">
                    <Redirect to="/tracks/new" />
                  </Route>
                  <Route exact path="/admin">
                    <RecoverableBoundary part="admin" label="The admin view">
                      <Admin />
                    </RecoverableBoundary>
                  </Route>
                  <Route exact path="/admin/duplicates">
                    <RecoverableBoundary part="admin" label="The admin view">
                      <AdminDuplicates />
                    </RecoverableBoundary>
                  </Route>
                  <Route exact path="/admin/mislabeled">
                    <RecoverableBoundary part="admin" label="The admin view">
                      <AdminMislabeled />
                    </RecoverableBoundary>
                  </Route>
                  <Route exact path="/admin/artist-split">
                    <RecoverableBoundary part="admin" label="The admin view">
                      <AdminArtistSplit />
                    </RecoverableBoundary>
                  </Route>
                  <Route exact path="/admin/jobs">
                    <RecoverableBoundary part="admin" label="The admin view">
                      <AdminJobs />
                    </RecoverableBoundary>
                  </Route>
                  <Route exact path="/carts">
                    <Redirect to={`/carts/${this.state.carts[0].uuid}`} />
                  </Route>
                  <Route
                    path="/:path"
                    render={(props) => {
                      const {
                        location: { pathname },
                      } = window
                      // The admin views render via their own routes above; this
                      // catch-all also matches /admin*, so bail out here to avoid
                      // rendering the tracks list + player frame over them.
                      if (pathname.startsWith('/admin')) {
                        return null
                      }
                      const pathParts = pathname.slice(1).split('/')
                      const settingsVisible = pathname.match(/\/settings\/?/)
                      const notificationsVisible = pathParts[0] === 'notifications'
                      const notificationsTab = ['activity', 'samples', 'subscriptions'].includes(pathParts[1])
                        ? pathParts[1]
                        : 'activity'
                      let listState = this.state.listState
                      const routeListState = pathParts[0] === 'tracks' ? pathParts[1] || 'new' : pathParts[0]
                      if (routeListState && routeListState !== 'settings' && routeListState !== 'notifications') {
                        listState = routeListState
                      }

                      return (
                        <>
                          <RecoverableBoundary part="settings" label="The settings">
                            <Settings
                              carts={this.state.carts}
                              stores={this.state.stores}
                              onUpdateCarts={this.updateCarts.bind(this)}
                              notifications={this.state.notifications}
                              onRequestNotificationUpdate={this.requestNotificationUpdate.bind(this)}
                              onSetStarred={this.setStarred.bind(this)}
                              // TODO(types): Settings calls this with an interval such as '1 months', but markHeard takes a track
                              onMarkHeardClicked={this.markHeard.bind(this) as unknown as (interval: string) => unknown}
                              onUpdateEmail={this.updateEmail.bind(this)}
                              onCreateCart={this.createCart.bind(this)}
                              newTracks={this.state.tracksData.meta.newTracks}
                              totalTracks={this.state.tracksData.meta.totalTracks}
                              userSettings={this.state.userSettings}
                              scoreWeights={this.state.scoreWeights}
                              tracks={this.state.tracksData.tracks}
                              follows={this.state.follows}
                              dockedPlayerVisible={Boolean(settingsVisible && this.state.currentTrack)}
                              style={{ display: settingsVisible ? 'block' : 'none' }}
                            />
                          </RecoverableBoundary>
                          {notificationsVisible ? (
                            <RecoverableBoundary part="notifications" label="The notifications page">
                              <NotificationsPage
                                visible
                                tab={notificationsTab}
                                currentTrackId={this.state.currentTrack?.id}
                                unreadCount={this.state.unreadNotificationCount}
                                onUnreadChanged={this.refreshUnreadNotificationCount.bind(this)}
                                onPlay={this.setCurrentTrack.bind(this)}
                                notifications={this.state.notifications}
                                stores={this.state.stores}
                                emailVerified={Boolean(this.state.userSettings?.emailVerified)}
                                onRequestNotificationUpdate={this.requestNotificationUpdate.bind(this)}
                                onFollowsChanged={this.updateFollows.bind(this)}
                                carts={this.state.carts}
                                follows={this.state.follows}
                                processingCart={this.state.processingCart}
                                processingTrack={this.state.processingTrack}
                                onMarkHeard={this.markHeard.bind(this)}
                                onCartButtonClick={this.handleCartButtonClick.bind(this)}
                                onCreateCartClick={this.handleCreateCartClick.bind(this)}
                                onMarkPurchased={this.onMarkPurchased.bind(this)}
                                onAddEntityToSearch={this.addEntityToSearch.bind(this)}
                                style={{ order: 2 }}
                              />
                            </RecoverableBoundary>
                          ) : null}
                          <Player
                            panelOnly={Boolean(notificationsVisible)}
                            carts={this.state.carts}
                            fetchingCartDetails={this.state.fetchingCartDetails}
                            currentTrack={this.state.currentTrack}
                            playingFrom={this.state.playingFrom}
                            docked={Boolean(settingsVisible)}
                            follows={this.state.follows}
                            heardTracks={this.state.heardTracks}
                            initialPosition={this.state.initialPosition}
                            isMobile={this.state.isMobile}
                            listState={settingsVisible ? 'new' : listState}
                            mode="app"
                            newTracks={this.state.tracksData.meta.newTracks}
                            processingCart={this.state.processingCart}
                            processingTrack={this.state.processingTrack}
                            searchTerms={this.state.searchTerms || []}
                            searchError={this.state.searchError}
                            searchInProgress={this.state.searchInProgress}
                            searchResults={this.state.searchResults}
                            cartSearch={this.state.listState === 'search' ? this.state.cartSearch : null}
                            onCartSearchChange={this.updateCartSearch.bind(this)}
                            similarSearch={this.similarTrackSearchFilters()}
                            onSimilarSearchChange={this.updateSimilarSearchFilters.bind(this)}
                            onCartSearchMiss={this.markCartSearchMiss.bind(this)}
                            onSaveCartSearchGroup={this.saveCartSearchGroup.bind(this)}
                            onFindSimilarToCart={this.findSimilarToCart.bind(this)}
                            selectedCart={this.state.listState === 'carts' ? this.state.selectedCart : undefined}
                            cartReview={this.state.cartReview}
                            notice={this.state.notice}
                            onSetCartReviewEnabled={this.setCartReviewEnabled.bind(this)}
                            onSetCartReviewFilter={this.setCartReviewFilter.bind(this)}
                            onSetCartStoreFocus={this.setCartStoreFocus.bind(this)}
                            onDecideCartTrack={this.decideCartTrack.bind(this)}
                            onModifyReviewedTracks={this.modifyReviewedTracks.bind(this)}
                            onMarkAcceptedPurchased={this.markAcceptedPurchased.bind(this)}
                            onShowNotice={this.showNotice.bind(this)}
                            onDismissNotice={this.dismissNotice.bind(this)}
                            stores={this.state.stores}
                            totalTracks={this.state.tracksData.meta.totalTracks}
                            tracks={this.state.tracksData.tracks}
                            markHeard={this.markHeard.bind(this)}
                            setHeard={this.setHeard.bind(this)}
                            loadingMore={
                              listState === 'carts'
                                ? !!(this.state.cartPagination && this.state.cartPagination.loadingMore)
                                : this.state.loadingMore
                            }
                            hasMore={this.hasMoreTracks()}
                            onAddToCart={this.addToCart.bind(this)}
                            onClosePopups={this.closePopups.bind(this)}
                            onCreateCart={this.createCart.bind(this)}
                            onHandleCartButtonClick={this.handleCartButtonClick.bind(this)}
                            onHandleCreateCartClick={this.handleCreateCartClick.bind(this)}
                            onIgnoreArtist={this.ignoreArtist.bind(this)}
                            onIgnoreArtistsByLabels={this.ignoreArtistsByLabels.bind(this)}
                            onIgnoreLabel={this.ignoreLabel.bind(this)}
                            onIgnoreRelease={this.ignoreRelease.bind(this)}
                            onLoadMore={this.loadMoreTracks.bind(this)}
                            onLoadMoreCartTracks={this.loadMoreCartTracks.bind(this)}
                            onMarkPurchased={this.onMarkPurchased.bind(this)}
                            onOpenFollowPopup={this.openFollowPopup.bind(this)}
                            onOpenIgnorePopup={this.openIgnorePopup.bind(this)}
                            onRemoveFromCart={this.removeFromCart.bind(this)}
                            onRequestNotificationUpdate={this.requestNotificationUpdate.bind(this)}
                            onSelectCart={this.selectCart.bind(this)}
                            onSetCurrentTrack={this.setCurrentTrack.bind(this)}
                            onSetListState={this.setListState.bind(this)}
                            onUpdateCarts={this.updateCarts.bind(this)}
                            onUpdateTracksClicked={this.updateTracks.bind(this)}
                            onAddEntityToSearch={this.addEntityToSearch.bind(this)}
                            style={{ display: !settingsVisible || this.state.currentTrack ? 'flex' : 'none' }}
                          />
                        </>
                      )
                    }}
                  />
                </>
              )}
            </Router>
          </Root>
        </ErrorNoticeContext.Provider>
      </ErrorBoundary>
    )
  }
}

export default App
