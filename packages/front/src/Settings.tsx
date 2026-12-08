import './Settings.css'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import React, { Component } from 'react'
import { requestJSONwithCredentials, requestWithCredentials } from './request-json-with-credentials'
import SpinnerButton from './SpinnerButton'
import Spinner from './Spinner'
import ToggleButton from './ToggleButton'
import CopyToClipboardButton from './CopyToClipboardButton'
import * as R from 'ramda'
import scoreWeightDetails from './scoreWeights'
import Tracks from './Tracks'
import FollowItemButton from './FollowItemButton'
import { NavLink, withRouter } from 'react-router-dom'
import type { RouteComponentProps } from 'react-router-dom'
import type { Cart, CartStoreDetails, ScoreWeight, StoreAuthorization, StoreDetails, UserSettings } from 'fomoplayer_shared/types'
import { apiURL } from './config'
import { entitySubscriptionText, isSubscribed } from './subscriptions'
import ExternalLink from './ExternalLink'
import Onboarding from './Onboarding'
import { SettingsHelp } from './SettingsHelp'
import { CartSelectorDropDownButton } from './CartSelectorDropDownButton'
import ImportPlaylistButton from './ImportPlaylistButton'
import FollowedItem from './FollowedItem'
import FollowCarousel from './FollowCarousel'
import SearchBar from './SearchBar'
import ConfirmButton from './ConfirmButton'
import type { CartRecord, Follows } from './App'
import type { ListRow } from './Tracks'
import type { SubscriptionNotification } from './subscriptions'

// TODO(types): these components are still JavaScript, so their props are inferred as all required. Cast to a loose
// component type until they are converted, then remove the casts.
type LooseComponent = React.ComponentType<Record<string, unknown>>
const LooseFollowItemButton = FollowItemButton as unknown as LooseComponent
const LooseFollowedItem = FollowedItem as unknown as LooseComponent
const LooseFollowCarousel = FollowCarousel as unknown as LooseComponent
const LooseConfirmButton = ConfirmButton as unknown as LooseComponent
const LooseCartSelector = CartSelectorDropDownButton as unknown as LooseComponent
const LooseImportPlaylistButton = ImportPlaylistButton as unknown as LooseComponent
const LooseCopyToClipboardButton = CopyToClipboardButton as unknown as LooseComponent
const LooseExternalLink = ExternalLink as unknown as LooseComponent

// A follow as GET /me/follows/{artists,labels} returns it; only the fields Settings reads.
interface FollowRow {
  id?: number
  name: string
  url?: string
  store: { name: string; starred?: boolean; watchId?: number }
  storeArtistId?: number | string
  storeLabelId?: number | string
}

interface PlaylistFollowRow {
  id: number | string
  name: string
  title?: string
  url?: string
  storeName?: string
  playlistStoreId?: number | string
}

interface FollowSuggestion {
  id: number
  name: string
  url?: string
  storeName: string
  count: number
  img?: string
}

interface FollowSuggestions {
  artists: FollowSuggestion[]
  labels: FollowSuggestion[]
}

// One result of a store search or of /followDetails.
interface FollowDetail {
  id?: number | string
  name: string
  type: string
  url: string
  img?: string
  store: { name: string }
}

interface IgnoreRow {
  id: number
  name: string
}

interface ArtistOnLabelIgnore {
  artist: IgnoreRow
  label: IgnoreRow
}

interface SpotifyPlaylist {
  id?: string
  url: string
  name: string
  img?: string
}

interface ImportedArtist {
  name: string
  url: string
}

type FollowType = 'artist' | 'label' | 'playlist'

// { [storeName]: { artist, label, playlist } }: true while that category's request is pending.
type UpdatingFollowDetails = Record<string, Record<string, boolean>>

export interface SettingsProps extends RouteComponentProps {
  carts: CartRecord[]
  stores: StoreDetails[]
  onUpdateCarts: () => Promise<unknown>
  notifications: SubscriptionNotification[]
  onRequestNotificationUpdate?: (
    operations: { op: 'add' | 'remove'; storeName: string; text: string }[],
  ) => Promise<unknown> | unknown
  onSetStarred: (type: string, followId: number | string, starred: boolean) => Promise<unknown> | unknown
  onMarkHeardClicked: (interval: string) => Promise<unknown> | unknown
  onUpdateEmail: (email: string) => Promise<unknown> | unknown
  onCreateCart: (name: string) => Promise<Cart | undefined | void> | unknown
  newTracks?: number
  totalTracks?: number
  userSettings: Partial<UserSettings>
  scoreWeights: ScoreWeight[] | Record<string, never>
  tracks: { new: ListRow[]; [list: string]: ListRow[] }
  follows?: Follows
  dockedPlayerVisible?: boolean
  style?: React.CSSProperties
}

export interface SettingsState {
  followQuery: string
  artistFollows: FollowRow[]
  labelFollows: FollowRow[]
  playlistFollows: PlaylistFollowRow[]
  followSuggestions: FollowSuggestions
  updatingSuggestion: string | null
  artistOnLabelIgnores: ArtistOnLabelIgnore[]
  artistIgnores: IgnoreRow[]
  labelIgnores: IgnoreRow[]
  notifications: SubscriptionNotification[]
  notificationSearch: string
  cartName: string
  email: string
  updatingEmail: boolean
  emailVerificationRequested: boolean
  emailVerificationFailed: boolean
  updatingFollowWithUrl: string | null | undefined
  updatingFollowDetails: UpdatingFollowDetails | null
  updatingCarts: boolean
  updatingArtistOnLabelIgnores: boolean
  updatingArtistIgnores: boolean
  updatingLabelIgnores: boolean
  updatingNotifications: boolean
  updatingCartSync: number | null
  addingCart: boolean
  removingCart: boolean
  followDetailsDebounce: ReturnType<typeof setTimeout> | undefined
  followDetails: FollowDetail[] | undefined
  followSearchController: AbortController | undefined
  scoreWeightsDebounce: ReturnType<typeof setTimeout> | undefined
  markingHeard: string | null
  settingCartPublic: number | null
  publicCarts: Set<number>
  syncedCarts: Record<number, CartStoreDetails[]>
  page: string
  scoreWeights: ScoreWeight[]
  tracks: SettingsProps['tracks']
  helpActive: boolean
  importingPlaylist: string | null
  importedPlaylists: string[] | null
  importedArtists: ImportedArtist[]
  exportingFollowedArtists: boolean
  followedArtistsExportSuccess: boolean | null
  authorizations: StoreAuthorization[]
  followedTab: string
  followResultsTab: string
  followedArtistsFilter: string
  followedLabelsFilter: string
  followedPlaylistsFilter: string
  editingCartNameId: number | null
  cartNameEditorValue: string
  cloningCartId: number | null
  mediaButtonBehavior: string
  playPauseAddToCart: boolean
  playPauseAddToCartDelay: number | string
  playPauseAddToCartCartId: string
  // Set later than the constructor.
  loading?: boolean
  updatingNotificationBell?: string | null
  updatingArtistFollows?: boolean
  updatingLabelFollows?: boolean
  updatingPlaylistFollows?: boolean
  updatingCartNameId?: number | null
  updatingTracks?: boolean
  deletingCart?: number | null
  deauthorizingSpotify?: boolean
  importingFollowedArtists?: boolean
  followedArtistsImportFailed?: boolean
  fetchingPlaylists?: boolean
  spotifyPlaylists?: SpotifyPlaylist[]
}

const waitUntil = async (predicate: () => boolean, retryMs = 50): Promise<unknown> =>
  predicate()
    ? null
    : new Promise<unknown>((resolve, reject) =>
        setTimeout(async () => {
          try {
            const result = await waitUntil(predicate, retryMs)
            resolve(result)
          } catch (e) {
            reject(e)
          }
        }, retryMs),
      )

const spotifyAuthorizationURL = `${apiURL}/auth/spotify?path=/settings/integrations`
const AuthorizationButtons = (props: { hasWriteAccess?: boolean }) => (
  <>
    <p>
      <span className={'input-layout'}>
        {!props.hasWriteAccess && (
          <a
            href={`${spotifyAuthorizationURL}&write=true`}
            className="button button-push_button button-push_button-small button-push_button-primary no-style-link"
          >
            Grant read and write access
          </a>
        )}
        {props.hasWriteAccess !== false && (
          <>
            <a
              href={`${spotifyAuthorizationURL}&write=false`}
              className="button button-push_button button-push_button-small button-push_button-primary no-style-link"
            >
              {props.hasWriteAccess === true ? 'Revoke write access' : 'Grant read-only access'}
            </a>
          </>
        )}
      </span>
      {props.hasWriteAccess === true && <RevokeWarning />}
    </p>
  </>
)

const RevokeWarning = () => (
  <div style={{ fontSize: '75%', marginTop: 5 }}>Warning! This will disable all cart synchronizations</div>
)

const FOLLOW_RESULT_CATEGORIES = ['artist', 'label', 'playlist']

// updatingFollowDetails is { [storeName]: { artist, label, playlist } } | null; flip
// one store's category to done, keeping null (a cleared search) as null.
const markCategoryDone = (
  updating: UpdatingFollowDetails | null,
  storeName: string,
  category: string,
): UpdatingFollowDetails | null =>
  updating && { ...updating, [storeName]: { ...updating[storeName], [category]: false } }

class Settings extends Component<SettingsProps, SettingsState> {
  markHeardButton = (label: string, interval: string) => (
    <LooseConfirmButton
      disabled={this.state.markingHeard !== null}
      loading={this.state.markingHeard === interval}
      onClick={async () => {
        this.setState({ markingHeard: interval })
        await this.props.onMarkHeardClicked(interval)
        this.setState({ markingHeard: null })
      }}
      label={label}
      confirmLabel={`Confirm marking ${label.toLowerCase()} heard?`}
      processingLabel={'Marking heard'}
    />
  )

  constructor(props: SettingsProps) {
    super(props)
    let page = window.location.pathname.split('/').pop()
    page = !page || page === 'settings' ? 'following' : page === 'notifications' ? 'email' : page

    this.state = {
      followQuery: '',
      artistFollows: [],
      labelFollows: [],
      playlistFollows: [],
      followSuggestions: { artists: [], labels: [] },
      updatingSuggestion: null,
      artistOnLabelIgnores: [],
      artistIgnores: [],
      labelIgnores: [],
      notifications: this.props.notifications,
      notificationSearch: '',
      cartName: '',
      email: props.userSettings.email || '',
      updatingEmail: false,
      emailVerificationRequested: false,
      emailVerificationFailed: false,
      updatingFollowWithUrl: null,
      updatingFollowDetails: null,
      updatingCarts: false,
      updatingArtistOnLabelIgnores: false,
      updatingArtistIgnores: false,
      updatingLabelIgnores: false,
      updatingNotifications: false,
      updatingCartSync: null,
      addingCart: false,
      removingCart: false,
      followDetailsDebounce: undefined,
      followDetails: undefined,
      followSearchController: undefined,
      scoreWeightsDebounce: undefined,
      markingHeard: null,
      settingCartPublic: null,
      publicCarts: new Set(props.carts.filter((cart) => cart.isPublic).map((cart) => cart.id)),
      syncedCarts: Object.fromEntries(
        props.carts
          .filter((cart) => cart.storeDetails)
          .map(({ id, storeDetails }) => [id, storeDetails]),
      ) as Record<number, CartStoreDetails[]>,
      page,
      // TODO(types): App passes {} until the weights are loaded; Settings then fails on `.find` and `.filter`.
      scoreWeights: this.props.scoreWeights as ScoreWeight[],
      tracks: this.props.tracks,
      helpActive: false,
      importingPlaylist: null,
      importedPlaylists: [],
      importedArtists: [],
      exportingFollowedArtists: false,
      followedArtistsExportSuccess: null,
      authorizations: [],
      followedTab: 'artists',
      followResultsTab: 'artist',
      followedArtistsFilter: '',
      followedLabelsFilter: '',
      followedPlaylistsFilter: '',
      editingCartNameId: null,
      cartNameEditorValue: '',
      cloningCartId: null,
      mediaButtonBehavior: localStorage.getItem('mediaButtonBehavior') || 'seek',
      playPauseAddToCart: (localStorage.getItem('playPauseDoubleClickAddToCart') || 'true') === 'true',
      playPauseAddToCartDelay: parseInt(localStorage.getItem('playPauseDoubleClickDelay') ?? '', 10) || 1000,
      playPauseAddToCartCartId: localStorage.getItem('playPauseDoubleClickCartId') || '',
    }

    this.markHeardButton.bind(this)
  }

  async componentDidMount() {
    if (this.props.location.pathname.match(/^\/settings\/notifications\/?$/)) {
      this.props.history.replace('/settings/email')
    }
    try {
      await Promise.all([
        this.updateFollows(),
        this.updateFollowSuggestions(),
        this.updateIgnores(),
        this.updateAuthorizations(),
      ])
    } catch (e) {
      console.error(e)
    }

    this.setState({ loading: false })
  }

  // TODO(types): `stores` holds store objects (`{ storeName, ... }`), not names, so this is always false and the
  // Integrations tab never shows. Kept as it was.
  hasSpotifyStore() {
    return (this.props.stores as unknown as string[]).includes('spotify')
  }

  async updateFollows() {
    await this.updateArtistFollows()
    await this.updateLabelFollows()
    await this.updatePlaylistFollows()
  }

  async updateArtistFollows() {
    const artistFollows = await requestJSONwithCredentials({
      path: `/me/follows/artists`,
    })

    this.setState({ artistFollows })
  }

  async updateLabelFollows() {
    const labelFollows = await requestJSONwithCredentials({
      path: `/me/follows/labels`,
    })
    this.setState({ labelFollows })
  }

  async updatePlaylistFollows() {
    const playlistFollows = await requestJSONwithCredentials({
      path: `/me/follows/playlists`,
    })
    this.setState({ playlistFollows })
  }

  async updateFollowSuggestions() {
    const followSuggestions = await requestJSONwithCredentials({
      path: `/me/follows/suggestions`,
    })
    this.setState({ followSuggestions })
    // Backfill cover images without blocking the list render.
    this.enrichSuggestionImages(followSuggestions)
  }

  async enrichSuggestionImages({ artists = [], labels = [] }: Partial<FollowSuggestions>) {
    const urls = [...artists, ...labels].map(({ url }) => url).filter(Boolean)
    if (urls.length === 0) {
      return
    }
    try {
      const images = await requestJSONwithCredentials<{ url: string; img?: string }[]>({
        path: `/me/follows/suggestions/images`,
        method: 'POST',
        body: { urls },
      })
      const imgByUrl = new Map(images.filter(({ img }) => img).map(({ url, img }) => [url, img] as [string, string]))
      const merge = (items: FollowSuggestion[] | undefined) => (items ?? []).map((s) => (s.url && imgByUrl.has(s.url) ? { ...s, img: imgByUrl.get(s.url) } : s))
      this.setState((prev) => ({
        followSuggestions: {
          ...prev.followSuggestions,
          artists: merge(prev.followSuggestions.artists),
          labels: merge(prev.followSuggestions.labels),
        },
      }))
    } catch (e) {
      console.error('Enriching suggestion images failed', e)
    }
  }

  async onFollowSuggestionClick(type: FollowType, { id, name, url }: { id: number; name: string; url?: string }) {
    this.setState({ updatingSuggestion: `${type}-${id}` })
    try {
      await this.onFollowItemClick(url, name, type)
      // Drop the now-followed suggestion and refresh from the server so the
      // counts and remaining suggestions stay in sync.
      this.removeSuggestionFromState(type, id)
      await this.updateFollowSuggestions()
    } catch (e) {
      console.error('Following suggestion failed', e)
    } finally {
      this.setState({ updatingSuggestion: null })
    }
  }

  async onIgnoreSuggestionClick(type: FollowType, id: number) {
    this.setState({ updatingSuggestion: `${type}-${id}` })
    try {
      await requestWithCredentials({
        path: `/me/follows/suggestions/ignores`,
        method: 'POST',
        body: { type, id },
      })
      this.removeSuggestionFromState(type, id)
    } catch (e) {
      console.error('Ignoring suggestion failed', e)
    } finally {
      this.setState({ updatingSuggestion: null })
    }
  }

  removeSuggestionFromState(type: FollowType, id: number) {
    const key = type === 'artist' ? 'artists' : 'labels'
    this.setState((prev) => ({
      followSuggestions: {
        ...prev.followSuggestions,
        [key]: (prev.followSuggestions[key] ?? []).filter((s) => s.id !== id),
      },
    }))
  }

  async updateIgnores() {
    await Promise.all([this.updateArtistIgnores(), this.updateLabelIgnores(), this.updateArtistOnLabelIgnores()])
  }

  async updateArtistIgnores() {
    const artistIgnores = await requestJSONwithCredentials({
      path: `/me/ignores/artists`,
    })
    this.setState({ artistIgnores })
  }

  async updateLabelIgnores() {
    const labelIgnores = await requestJSONwithCredentials({
      path: `/me/ignores/labels`,
    })
    this.setState({ labelIgnores })
  }

  async updateArtistOnLabelIgnores() {
    const artistOnLabelIgnores = await requestJSONwithCredentials({
      path: `/me/ignores/artists-on-labels`,
    })
    this.setState({ artistOnLabelIgnores })
  }

  // The bell on a followed artist or label: notify about its new tracks through the artist:<id> / label:<id> search
  // subscription for that store.
  notifyBellProps(type: string, entityId: number | undefined, storeName: string) {
    if (entityId === undefined || entityId === null || !this.props.onRequestNotificationUpdate) return {}
    const text = entitySubscriptionText(type, entityId)
    const notifyOn = isSubscribed(this.props.notifications, text, storeName)
    // New subscriptions need a verified email; an existing one can still be turned off
    const emailVerified = Boolean(this.props.userSettings?.emailVerified)
    return {
      notifyOn,
      notifyDisabled: this.state.updatingNotificationBell === text || (!notifyOn && !emailVerified),
      notifyDisabledReason: !notifyOn && !emailVerified ? 'Verify your email in Settings › Email to subscribe' : undefined,
      onNotifyClick: async (e: React.MouseEvent) => {
        e.stopPropagation()
        this.setState({ updatingNotificationBell: text })
        try {
          await this.props.onRequestNotificationUpdate!([{ op: notifyOn ? ('remove' as const) : ('add' as const), storeName, text }])
        } finally {
          this.setState({ updatingNotificationBell: null })
        }
      },
    }
  }

  async updateAuthorizations() {
    const authorizations = await requestJSONwithCredentials({
      path: `/me/authorizations`,
    })
    this.setState({ authorizations })
  }

  async setCartPublic(cartId: number, setPublic: boolean) {
    this.setState({ settingCartPublic: cartId, updatingCarts: true })
    await requestWithCredentials({
      path: `/me/carts/${cartId}`,
      method: 'POST',
      body: {
        isPublic: setPublic,
      },
    })
    const updatedPublicCarts = new Set(this.state.publicCarts)
    setPublic ? updatedPublicCarts.add(cartId) : updatedPublicCarts.delete(cartId)
    this.setState({ settingCartPublic: null, updatingCarts: false, publicCarts: updatedPublicCarts })
  }

  async setCartSync(cartId: number, setSync: boolean) {
    this.setState({ updatingCartSync: cartId })
    try {
      const res = await requestWithCredentials({
        path: `/me/carts/${cartId}/sync/spotify`,
        method: 'POST',
        body: { setSync },
      })
      // The toggle and the playlist link read the cart's storeDetails entries, so store the entry the API returns.
      const others = (this.state.syncedCarts[cartId] || []).filter(({ storeName }) => storeName !== 'Spotify')
      const details = setSync ? [...others, await res.json()] : others
      const updatedSyncedCarts = { ...this.state.syncedCarts }
      details.length > 0 ? (updatedSyncedCarts[cartId] = details) : delete updatedSyncedCarts[cartId]
      this.setState({ syncedCarts: updatedSyncedCarts })
    } catch (e) {
      console.error('Failed to set cart sync status', e)
    } finally {
      this.setState({ updatingCartSync: null, updatingCarts: false })
    }
  }

  onShowPage(page: string) {
    this.setState({ page })
    this.props.history.push(`/settings/${page}`)
  }

  onShowFollowedTab(tab: string) {
    this.setState({ followedTab: tab })
  }

  onShowFollowResultsTab(tab: string) {
    this.setState({ followResultsTab: tab })
  }

  isFollowCategoryPending(type: string) {
    const updating = this.state.updatingFollowDetails
    return updating !== null && Object.values(updating).some((perStore) => perStore?.[type])
  }

  renderFollowResults() {
    const groupedByType = R.groupBy(R.prop('type'), this.state.followDetails ?? [])
    const tabs = [
      ['artist', 'Artists'],
      ['label', 'Labels'],
      ['playlist', 'Playlists'],
    ].filter(([type]) => (groupedByType[type] ?? []).length > 0 || this.isFollowCategoryPending(type))
    if (tabs.length === 0) return 'No results found'
    const activeTab = tabs.some(([type]) => type === this.state.followResultsTab)
      ? this.state.followResultsTab
      : tabs[0]?.[0]
    const items = groupedByType[activeTab] ?? []

    return (
      <>
        <div
          className="select-button select-button--container state-select-button--container noselect"
          style={{ marginTop: 16, marginBottom: 16 }}
        >
          {tabs.map(([type, label]) => (
            <React.Fragment key={type}>
              <input
                type="radio"
                id={`settings-follow-results-${type}`}
                name="settings-follow-results"
                checked={activeTab === type}
                onChange={() => this.onShowFollowResultsTab(type)}
              />
              <label
                className="select_button-button  select_button-button__large"
                htmlFor={`settings-follow-results-${type}`}
              >
                {label}{' '}
                {this.isFollowCategoryPending(type) ? (
                  <Spinner size="small" />
                ) : (
                  <span className="follow-results-count">{(groupedByType[type] ?? []).length}</span>
                )}
              </label>
            </React.Fragment>
          ))}
        </div>
        {R.sortBy(
          R.prop(0),
          Object.entries(
            R.groupBy(
              // The boolean becomes the group key 'true' or 'false'.
              R.propSatisfies(
                (name: string) => name.toLocaleLowerCase() !== this.state.followQuery.toLocaleLowerCase(),
                'name',
              ) as unknown as (item: FollowDetail) => string,
              items,
            ),
          ),
        ).map(([isNotExactMatch, grouped]) => (
          <React.Fragment key={`${activeTab}-${isNotExactMatch}`}>
            {activeTab !== 'playlist' && <h6>{isNotExactMatch === 'true' ? 'Related:' : 'Exact matches:'}</h6>}
            <LooseFollowCarousel data-test="follow-results-carousel" label={`${activeTab} search results`}>
              {grouped!.map(({ id, name, store: { name: storeName }, type, url, img }) => (
                <li key={`${storeName}-${type}-${id ?? url}`}>
                  <LooseFollowItemButton
                    id={id}
                    name={name}
                    storeName={storeName}
                    type={type}
                    url={url}
                    img={img}
                    disabled={this.getFollowItemDisabled(type, { id, url, storeName })}
                    loading={this.state.updatingFollowWithUrl === url}
                    onClick={(() => this.onFollowItemClick(url, name, type)).bind(this)}
                    data-onboarding-id="follow-item"
                  />
                </li>
              ))}
            </LooseFollowCarousel>
          </React.Fragment>
        ))}
      </>
    )
  }

  renderSuggestionList(type: FollowType, suggestions: FollowSuggestion[]) {
    const label = type === 'artist' ? 'Artists' : 'Labels'
    return (
      <>
        <h5>
          {label} ({suggestions.length})
        </h5>
        <LooseFollowCarousel data-test="follow-suggestions-carousel" label={`${label.toLowerCase()} suggestions`}>
          {suggestions.map(({ id, name, url, storeName, count, img }) => {
            const busy = this.state.updatingSuggestion === `${type}-${id}`
            return (
              <li
                key={`${type}-${id}`}
                className="follow-suggestion-item"
                data-test="follow-suggestion"
                data-test-suggestion-type={type}
                data-test-suggestion-id={id}
                data-test-suggestion-name={name}
              >
                <LooseFollowItemButton
                  id={id}
                  name={name}
                  storeName={storeName.toLowerCase()}
                  type={type}
                  url={url}
                  img={img}
                  loading={busy}
                  disabled={this.state.updatingSuggestion !== null}
                  onClick={() => this.onFollowSuggestionClick(type, { id, name, url })}
                  data-test="follow-suggestion-follow"
                />
                <span className="follow-suggestion-count" title={`${count} purchased track(s)`}>
                  {count}
                </span>
                <button
                  className="follow-suggestion-ignore-button"
                  disabled={this.state.updatingSuggestion !== null}
                  title={`Ignore suggestion for ${name}`}
                  data-test="follow-suggestion-ignore"
                  onClick={(e) => {
                    e.stopPropagation()
                    this.onIgnoreSuggestionClick(type, id)
                  }}
                >
                  <FontAwesomeIcon icon="times-circle" />
                </button>
              </li>
            )
          })}
        </LooseFollowCarousel>
      </>
    )
  }

  renderFollowSuggestions() {
    const { artists = [], labels = [] } = this.state.followSuggestions ?? {}
    if (artists.length === 0 && labels.length === 0) {
      return null
    }
    return (
      <div className="follow-suggestions" data-test="follow-suggestions">
        <h4>Suggestions from your purchases</h4>
        <p style={{ fontSize: '90%', marginTop: 0 }}>
          Artists and labels behind the tracks in your purchased cart that you are not following yet. Follow the ones
          you like, or ignore a suggestion to remove it from this list.
        </p>
        {artists.length > 0 && this.renderSuggestionList('artist', artists)}
        {labels.length > 0 && this.renderSuggestionList('label', labels)}
      </div>
    )
  }

  async setScoreWeight(property: string, value: number) {
    const newWeights = structuredClone(this.state.scoreWeights)
    newWeights.find(({ property: p }) => p === property)!.weight = value
    this.setState({ scoreWeights: newWeights })

    if (this.state.scoreWeightsDebounce) {
      clearTimeout(this.state.scoreWeightsDebounce)
      this.setState({
        scoreWeightsDebounce: undefined,
      })
    }

    const timeout = setTimeout(async () => {
      await requestWithCredentials({
        path: `/me/score-weights`,
        method: 'POST',
        body: newWeights,
      })

      try {
        this.setState({ updatingTracks: true })

        const { tracks } = await requestJSONwithCredentials({ path: `/me/tracks/new?limit=10` })

        this.setState({ tracks: { ...this.state.tracks, new: tracks }, updatingTracks: false })
      } catch (e) {
        console.error(e)
        this.setState({ updatingTracks: false })
      }
    }, 500)

    this.setState({ scoreWeightsDebounce: timeout })
  }

  clearSearch() {
    if (this.state.followSearchController) {
      this.state.followSearchController.abort()
    }
    this.setState({
      followQuery: '',
      updatingFollowDetails: null,
      followDetails: undefined,
      updatingFollowWithUrl: null,
      followSearchController: undefined,
    })
  }

  renderWeightInputs({ property, weight }: ScoreWeight) {
    const weightDetails = scoreWeightDetails[property]
    const numberProps = { min: weightDetails.min, max: weightDetails.max, step: weightDetails.step }
    const scaling = weightDetails.isPenalty ? -1 : 1
    const scaledWeight = scaling * weight
    return (
      <div style={{ display: 'table-row', margin: 5 }} key={property} className={'input-layout'}>
        <label
          style={{ display: 'table-cell', fontSize: '90%', verticalAlign: 'middle' }}
          htmlFor={`weights-${property}`}
        >
          {weightDetails.label}
        </label>
        <div style={{ display: 'table-cell', verticalAlign: 'middle' }}>
          <input
            id={`weights-${property}`}
            type="range"
            style={{
              display: 'table-cell',
            }}
            value={scaledWeight}
            onChange={(e) => this.setScoreWeight(property, Number(e.target.value) * scaling)}
            {...numberProps}
          />
        </div>
        <div style={{ display: 'table-cell', verticalAlign: 'middle' }}>
          <input
            type="number"
            value={scaledWeight}
            onChange={(e) => this.setScoreWeight(property, Number(e.target.value) * scaling)}
            style={{ display: 'table-cell' }}
            className={'text-input text-input-small text-input-dark '}
            {...numberProps}
          />
        </div>
        <div style={{ display: 'table-cell', fontSize: '60%', verticalAlign: 'middle' }}>
          <div style={{ marginLeft: 6 }}>{weightDetails.unit}</div>
        </div>
      </div>
    )
  }

  componentDidUpdate({ location: { pathname: prevPath } }: SettingsProps) {
    const newPath = this.props.location.pathname
    if (prevPath !== newPath && this.props.location.pathname.startsWith('/settings')) {
      const page = newPath.split('/').pop() || 'following'
      // Settings › Notifications became Settings › Email; its other contents moved to the Notifications page
      if (page === 'notifications') return this.props.history.replace('/settings/email')
      this.setState({ page })
    }
  }

  async renameCart(id: number, name: string) {
    this.setState({ updatingCartNameId: id })
    await requestWithCredentials({ path: `/me/carts/${id}`, method: 'POST', body: { name } })
    await this.props.onUpdateCarts()
    this.setState({ updatingCartNameId: null, editingCartNameId: null })
  }

  async cloneCart(id: number) {
    this.setState({ cloningCartId: id })

    try {
      // The cart is returned a page at a time; the copy gets every track.
      const trackIds: number[] = []
      let cart
      for (;;) {
        const response = await requestJSONwithCredentials({ path: `/me/carts/${id}?offset=${trackIds.length}&limit=500` })
        cart = response.cart
        trackIds.push(...response.tracks.map((track: { id: number }) => track.id))
        if (response.tracks.length === 0 || trackIds.length >= response.page.total) break
      }
      const createdCart = await requestJSONwithCredentials({
        path: `/me/carts`,
        method: 'POST',
        body: { name: `${cart.name} - Copy`, tracks: trackIds.map((trackId) => ({ trackId })) },
      })
      await this.props.onUpdateCarts()
      if (createdCart) {
        const cartId = `cart-${createdCart.uuid}`

        await waitUntil(() => {
          const cartElement = document.getElementById(cartId)
          if (!cartElement) return false
          cartElement.scrollIntoView({ behavior: 'smooth' })
          return true
        })
      }
    } catch (e) {
      console.error('Cloning cart failed', e)
    }
    this.setState({ cloningCartId: null })
  }

  render() {
    const spotifyAuthorization = this.state.authorizations?.find(({ store_name }) => store_name === 'Spotify')
    return (
      <div
        className="page-container scroll-container"
        // Room for the docked player bar at the bottom of the viewport, also when its waveform wraps above its row
        style={{ paddingBottom: this.props.dockedPlayerVisible ? 176 : 16, ...this.props.style }}
      >
        <SettingsHelp
          active={this.state.helpActive}
          onActiveChanged={(active) => this.setState({ helpActive: active })}
        />
        <div className="settings-container">
          <h2>
            Settings{' '}
            <FontAwesomeIcon
              icon="circle-question"
              style={{ fontSize: '50%', verticalAlign: 'top' }}
              onClick={() => {
                this.setState({ helpActive: !this.state.helpActive })
              }}
              data-onboarding-id="help-button"
            />
          </h2>
          <div>
            <div className="select-button select-button--container state-select-button--container noselect">
              <input
                type="radio"
                id="settings-state-following"
                name="settings-state"
                checked={this.state.page === 'following'}
                onChange={() => this.onShowPage('following')}
              />
              <label
                className="select_button-button  select_button-button__large"
                htmlFor="settings-state-following"
                data-help-id="following-tab"
              >
                Following
              </label>
              <input
                type="radio"
                id="settings-state-carts"
                name="settings-state"
                checked={this.state.page === 'carts'}
                onChange={() => this.onShowPage('carts')}
              />
              <label
                className="select_button-button  select_button-button__large"
                htmlFor="settings-state-carts"
                data-help-id="carts-tab"
              >
                Carts
              </label>
              <input
                type="radio"
                id="settings-state-email"
                name="settings-state"
                checked={this.state.page === 'email'}
                onChange={() => this.onShowPage('email')}
              />
              <label
                className="select_button-button select_button-button__large"
                htmlFor="settings-state-email"
                data-help-id="notifications-tab"
              >
                Email
              </label>
              <input
                type="radio"
                id="settings-state-player"
                name="settings-state"
                checked={this.state.page === 'player'}
                onChange={() => this.onShowPage('player')}
              />
              <label
                className="select_button-button select_button-button__large"
                htmlFor="settings-state-player"
                data-help-id="player-tab"
              >
                Player
              </label>
              <input
                type="radio"
                id="settings-state-ignores"
                name="settings-state"
                checked={this.state.page === 'ignores'}
                onChange={() => this.onShowPage('ignores')}
              />
              <label
                className="select_button-button select_button-button__large"
                htmlFor="settings-state-ignores"
                data-help-id="ignores-tab"
              >
                Ignores
              </label>
              <input
                type="radio"
                id="settings-state-sorting"
                name="settings-state"
                checked={this.state.page === 'sorting'}
                onChange={() => this.onShowPage('sorting')}
              />
              <label
                className="select_button-button  select_button-button__large"
                htmlFor="settings-state-sorting"
                data-help-id="sorting-tab"
              >
                Sorting
              </label>
              <input
                type="radio"
                id="settings-state-collection"
                name="settings-state"
                checked={this.state.page === 'collection'}
                onChange={() => this.onShowPage('collection')}
              />
              <label
                className="select_button-button select_button-button__large"
                htmlFor="settings-state-collection"
                data-help-id="collection-tab"
              >
                Collection
              </label>
              {this.hasSpotifyStore() && (
                <>
                  <input
                    type="radio"
                    id="settings-state-integrations"
                    name="settings-state"
                    checked={this.state.page === 'integrations'}
                    onChange={() => this.onShowPage('integrations')}
                  />
                  <label
                    className="select_button-button select_button-button__large"
                    htmlFor="settings-state-integrations"
                    data-help-id="integrations-tab"
                  >
                    Integrations
                  </label>
                </>
              )}
            </div>
          </div>
          {this.state.page === 'following' ? (
            <>
              <label>
                <h4>Search by name or URL to follow:</h4>
                <div className="input-layout" style={{ maxWidth: '40ch' }} data-onboarding-id="follow-search">
                  <SearchBar
                    disabled={this.state.updatingFollowWithUrl !== null}
                    styles="large dark"
                    value={this.state.followQuery}
                    onClearSearch={this.clearSearch.bind(this)}
                    onChange={({ target: { value: inputValue } }: React.ChangeEvent<HTMLInputElement>) => {
                      this.setState({
                        followQuery: inputValue,
                        followDetails: undefined,
                        updatingFollowDetails: null,
                      })
                      if (this.state.followDetailsDebounce) {
                        clearTimeout(this.state.followDetailsDebounce)
                        this.setState({ followDetailsDebounce: undefined })
                      }
                      // Supersede any in-flight search so its (possibly late) results
                      // can't be appended to a newer query's results.
                      if (this.state.followSearchController) {
                        this.state.followSearchController.abort()
                      }

                      if (inputValue === '') {
                        this.setState({ followSearchController: undefined })
                        return
                      }
                      this.setState({
                        updatingFollowDetails: Object.fromEntries(
                          this.props.stores.map(({ storeName }) => [
                            storeName,
                            Object.fromEntries(FOLLOW_RESULT_CATEGORIES.map((category) => [category, true])),
                          ]),
                        ),
                      })
                      const controller = new AbortController()
                      const { signal } = controller
                      const timeout = setTimeout(async () => {
                        if (this.state.followQuery.match('^https://')) {
                          try {
                            const results = await (
                              await requestWithCredentials({
                                path: `/followDetails?q=${encodeURIComponent(this.state.followQuery)}`,
                                signal,
                              })
                            ).json()
                            if (signal.aborted) return
                            this.setState({ followDetails: results, updatingFollowDetails: null })
                          } catch (e) {
                            if ((e as Error).name === 'AbortError') return
                            console.error('Error updating follow details', e)
                            this.setState({ updatingFollowDetails: null, followDetailsDebounce: undefined })
                          }
                        } else {
                          // One request per (store, category) so each category's results
                          // render as soon as its request completes, independently.
                          const requests = this.props.stores.flatMap(({ storeName }) =>
                            FOLLOW_RESULT_CATEGORIES.map((category) =>
                              requestWithCredentials({
                                path: `/stores/${storeName}/search/?q=${encodeURIComponent(
                                  this.state.followQuery,
                                )}&type=${category}`,
                                signal,
                              })
                                .then(async (res) =>
                                  (await res.json()).map((result: object) => ({ stores: [storeName], ...result })),
                                )
                                .then((json) => {
                                  if (signal.aborted) return
                                  this.setState((prev) => ({
                                    followDetails: R.uniqBy(
                                      R.prop('url'),
                                      R.sortBy(
                                        R.compose(R.toLower, R.prop('name')),
                                        (prev.followDetails ?? []).concat(json),
                                      ),
                                    ),
                                    updatingFollowDetails: markCategoryDone(
                                      prev.updatingFollowDetails,
                                      storeName,
                                      category,
                                    ),
                                  }))
                                })
                                .catch((e) => {
                                  if (signal.aborted || e.name === 'AbortError') return
                                  console.error('Error updating follow details', e)
                                  this.setState((prev) => ({
                                    updatingFollowDetails: markCategoryDone(
                                      prev.updatingFollowDetails,
                                      storeName,
                                      category,
                                    ),
                                  }))
                                }),
                            ),
                          )
                          Promise.all(requests).finally(() => {
                            if (!signal.aborted && this.state.followDetails?.length !== 0) {
                              if (Onboarding.active && Onboarding.isCurrentStep(Onboarding.steps.Search)) {
                                return setTimeout(() => Onboarding.helpers!.next(), 500)
                              }
                            }
                          })
                        }
                      }, 500)
                      this.setState({ followDetailsDebounce: timeout, followSearchController: controller })
                    }}
                  />
                </div>
                {this.state.followQuery.match('^https://') && this.state.followDetails === undefined ? (
                  this.state.updatingFollowDetails !== null && (
                    <>
                      <br />
                      Searching <Spinner size="large" />
                    </>
                  )
                ) : this.state.updatingFollowDetails === null && this.state.followDetails === undefined ? null : (
                  <>{this.renderFollowResults()}</>
                )}
                {this.hasSpotifyStore() && (
                  <div style={{ fontSize: '75%', marginTop: 5 }}>
                    <a
                      href=""
                      onClick={(e) => {
                        e.preventDefault()
                        this.setState({ page: 'integrations' })
                      }}
                    >
                      To import followed artists from Spotify use the integrations tab
                    </a>
                  </div>
                )}
              </label>
              {this.renderFollowSuggestions()}
              <h4>Followed</h4>
              <div
                className="select-button select-button--container state-select-button--container noselect"
                style={{ marginBottom: 16 }}
              >
                <input
                  type="radio"
                  id="settings-state-following-artists"
                  name="settings-state-following"
                  checked={this.state.followedTab === 'artists'}
                  onChange={() => this.onShowFollowedTab('artists')}
                />
                <label
                  className="select_button-button  select_button-button__large"
                  htmlFor="settings-state-following-artists"
                >
                  Artists ({this.state.artistFollows.length})
                </label>
                <input
                  type="radio"
                  id="settings-state-following-labels"
                  name="settings-state-following"
                  checked={this.state.followedTab === 'labels'}
                  onChange={() => this.onShowFollowedTab('labels')}
                />
                <label
                  className="select_button-button  select_button-button__large"
                  htmlFor="settings-state-following-labels"
                >
                  Labels ({this.state.labelFollows.length})
                </label>
                <input
                  type="radio"
                  id="settings-state-following-playlists"
                  name="settings-state-following"
                  checked={this.state.followedTab === 'playlists'}
                  onChange={() => this.onShowFollowedTab('playlists')}
                />
                <label
                  className="select_button-button  select_button-button__large"
                  htmlFor="settings-state-following-playlists"
                >
                  Playlists ({this.state.playlistFollows.length})
                </label>
              </div>
              {this.state.followedTab === 'artists' && (
                <>
                  <div className={'follow-filter'}>
                    <SearchBar
                      styles="large dark"
                      onChange={({ target: { value } }) =>
                        this.setState({ followedArtistsFilter: value.toLocaleLowerCase() })
                      }
                      value={this.state.followedArtistsFilter}
                      onClearSearch={() => this.setState({ followedArtistsFilter: '' })}
                    />
                  </div>
                  <ul className="no-style-list follow-list" data-test="followed-artists-list">
                    {this.state.artistFollows
                      .filter(
                        ({ name }) =>
                          this.state.followedArtistsFilter === '' ||
                          name.toLocaleLowerCase().includes(this.state.followedArtistsFilter),
                      )
                      .map(({ name, id: artistId, storeArtistId, store: { name: storeName, starred, watchId }, url }) => {
                        return (
                          <li key={storeArtistId} data-onboarding-id="follow-item">
                            <LooseFollowedItem
                              disabled={this.state.updatingArtistFollows}
                              onStarClick={async (e: React.MouseEvent) => {
                                e.stopPropagation()
                                this.setState({ updatingArtistFollows: true })
                                await this.props.onSetStarred('artists', watchId!, !starred)
                                await this.updateArtistFollows()
                                this.setState({ updatingArtistFollows: false })
                                if (Onboarding.active && Onboarding.isCurrentStep(Onboarding.steps.Star)) {
                                  setTimeout(() => Onboarding.helpers!.next(), 500)
                                }
                              }}
                              onUnfollowClick={async () => {
                                this.setState({ updatingArtistFollows: true })
                                await requestWithCredentials({
                                  path: `/me/follows/artists/${storeArtistId}`,
                                  method: 'DELETE',
                                })
                                await this.updateArtistFollows()
                                this.setState({ updatingArtistFollows: false })
                                if (Onboarding.active && Onboarding.isCurrentStep(Onboarding.steps.Unfollow)) {
                                  setTimeout(() => {
                                    document.querySelector('[data-onboarding-id=support-button]')!.scrollIntoView()
                                    Onboarding.helpers!.next()
                                  }, 500)
                                }
                              }}
                              {...{ storeName, title: name, starred, url }}
                              {...this.notifyBellProps('artist', artistId, storeName)}
                            />
                          </li>
                        )
                      })}
                  </ul>
                </>
              )}
              {this.state.followedTab === 'labels' && (
                <>
                  <div className={'follow-filter'}>
                    <SearchBar
                      styles="large dark"
                      onChange={({ target: { value } }) =>
                        this.setState({ followedLabelsFilter: value.toLocaleLowerCase() })
                      }
                      value={this.state.followedLabelsFilter}
                      onClearSearch={() => this.setState({ followedLabelsFilter: '' })}
                    />
                  </div>
                  <ul className="no-style-list follow-list" data-test="followed-labels-list">
                    {this.state.labelFollows
                      .filter(
                        ({ name }) =>
                          this.state.followedLabelsFilter === '' ||
                          name.toLocaleLowerCase().includes(this.state.followedLabelsFilter),
                      )
                      .map(({ name, id: labelId, url, storeLabelId, store: { name: storeName, watchId, starred } }, index) => (
                        <li key={`${storeLabelId ?? url ?? watchId ?? name}-${index}`}>
                          <LooseFollowedItem
                            disabled={this.state.updatingLabelFollows}
                            onStarClick={async (e: React.MouseEvent) => {
                              e.stopPropagation()
                              this.setState({ updatingLabelFollows: true })
                              await this.props.onSetStarred('labels', watchId!, !starred)
                              await this.updateLabelFollows()
                              this.setState({ updatingLabelFollows: false })
                            }}
                            onUnfollowClick={async () => {
                              this.setState({ updatingLabelFollows: true })
                              await requestWithCredentials({
                                path: `/me/follows/labels/${storeLabelId}`,
                                method: 'DELETE',
                              })
                              await this.updateLabelFollows()
                              this.setState({ updatingLabelFollows: false })
                            }}
                            {...{ storeName, title: name, starred, url }}
                            {...this.notifyBellProps('label', labelId, storeName)}
                          />
                        </li>
                      ))}
                  </ul>
                </>
              )}
              {this.state.followedTab === 'playlists' && (
                <>
                  <div className={'follow-filter'}>
                    <SearchBar
                      styles="large dark"
                      onChange={({ target: { value } }) =>
                        this.setState({ followedPlaylistsFilter: value.toLocaleLowerCase() })
                      }
                      value={this.state.followedPlaylistsFilter}
                      onClearSearch={() => this.setState({ followedPlaylistsFilter: '' })}
                    />
                  </div>
                  <ul className="no-style-list follow-list" data-test="followed-playlists-list">
                    {this.state.playlistFollows
                      .filter(
                        ({ name }) =>
                          this.state.followedPlaylistsFilter === '' ||
                          name.toLocaleLowerCase().includes(this.state.followedPlaylistsFilter),
                      )
                      .map(({ id, storeName, title }) => (
                        <li key={id}>
                          <LooseFollowedItem
                            disabled={this.state.updatingPlaylistFollows}
                            onUnfollowClick={async () => {
                              this.setState({ updatingPlaylistFollows: true })
                              await requestWithCredentials({
                                path: `/me/follows/playlists/${id}`,
                                method: 'DELETE',
                              })
                              await this.updatePlaylistFollows()
                              this.setState({ updatingPlaylistFollows: false })
                            }}
                            {...{ storeName, title }}
                          />
                        </li>
                      ))}
                  </ul>
                </>
              )}
            </>
          ) : null}
          {this.state.page === 'sorting' ? (
            <>
              <p>
                The track list is sorted according to the following weights. The purpose of the weights is to higlight
                the most relevant releases.
              </p>
              <label>
                <h4>Weights:</h4>
                <h5>Bonuses:</h5>
                <div style={{ display: 'table' }}>
                  {this.state.scoreWeights
                    .filter(({ property }) => !scoreWeightDetails[property].isPenalty)
                    .map(this.renderWeightInputs.bind(this))}
                </div>
                <h5>Penalties:</h5>
                <div style={{ display: 'table' }}>
                  {this.state.scoreWeights
                    .filter(({ property }) => scoreWeightDetails[property].isPenalty)
                    .map(this.renderWeightInputs.bind(this))}
                </div>
              </label>
              <h5>Preview:</h5>
              <div style={{ border: '1px solid black' }}>
                <Tracks
                  mode={'list'}
                  tracks={this.state.tracks.new.slice(0, 10) || []}
                  listState={'new'}
                  notifications={[]}
                  carts={[]}
                  height={380}
                  loading={this.state.updatingTracks}
                  onPreviewRequested={() => {}}
                  follows={this.props.follows}
                  stores={this.props.stores}
                  preview={true}
                />
              </div>
            </>
          ) : null}
          {this.state.page === 'carts' ? (
            <>
              <label>
                <h4>Create a new cart:</h4>
                <div className="input-layout">
                  <input
                    className="text-input text-input-large text-input-dark"
                    disabled={this.state.updatingCarts}
                    value={this.state.cartName}
                    onChange={(e) => this.setState({ cartName: e.target.value })}
                  />
                  <SpinnerButton
                    className="button button-push_button-large button-push_button-primary"
                    loading={this.state.addingCart}
                    disabled={this.state.cartName === '' || this.state.addingCart || this.state.updatingCarts}
                    label="Create"
                    loadingLabel="Creating"
                    onClick={async () => {
                      this.setState({ updatingCarts: true, addingCart: true })
                      try {
                        await this.props.onCreateCart(this.state.cartName)
                        this.setState({ cartName: '' })
                        await this.props.onUpdateCarts()
                      } catch (e) {
                        console.error(e)
                      }
                      this.setState({ updatingCarts: false, addingCart: false })
                    }}
                  />
                </div>
              </label>
              <h3>Carts</h3>
              <div>
                {this.props.carts.map(({ id, isDefault, isPublic, isPurchased, name, uuid }, index) => {
                  const buttonId = `sharing-${id}`
                  const cartPath = `/carts/${uuid}`
                  const publicLink = new URL(cartPath, window.location.href).toString()
                  const spotifyStoreDetails = this.state.syncedCarts[id]?.find(
                    ({ storeName }) => storeName === 'Spotify',
                  )
                  return (
                    <div key={id} id={`cart-${uuid}`}>
                      <h4
                        style={{
                          marginTop: index === 0 ? '1rem' : '3rem',
                          display: 'flex',
                          gap: 8,
                          alignItems: 'center',
                        }}
                      >
                        {this.state.editingCartNameId === id ? (
                          <>
                            <input
                              style={{ fontSize: '1rem', padding: 9 }}
                              disabled={Boolean(this.state.updatingCartNameId)}
                              value={this.state.cartNameEditorValue}
                              className={'text-input text-input-small text-input-dark'}
                              onChange={(e) => this.setState({ cartNameEditorValue: e.target.value })}
                            />{' '}
                            <SpinnerButton
                              loading={Boolean(this.state.updatingCartNameId)}
                              size={'small'}
                              onClick={() => this.renameCart(id, this.state.cartNameEditorValue)}
                            >
                              <FontAwesomeIcon icon={'save'} /> Save
                            </SpinnerButton>{' '}
                            <SpinnerButton
                              disabled={Boolean(this.state.updatingCartNameId)}
                              size={'small'}
                              onClick={() => this.setState({ editingCartNameId: null })}
                            >
                              <FontAwesomeIcon icon={'cancel'} /> Cancel
                            </SpinnerButton>
                          </>
                        ) : (
                          <>
                            <NavLink to={cartPath}>{name}</NavLink>{' '}
                            {!isDefault && !isPurchased && (
                              <>
                                <button
                                  className={
                                    'button button-push_button button-push_button-small button-push_button-primary'
                                  }
                                  onClick={() => this.setState({ editingCartNameId: id, cartNameEditorValue: name })}
                                >
                                  <FontAwesomeIcon icon={'pen'} /> Rename
                                </button>{' '}
                                <LooseConfirmButton
                                  icon={'trash'}
                                  loading={this.state.deletingCart === id}
                                  disabled={
                                    this.state.addingCart || this.state.updatingCarts || this.state.deletingCart
                                  }
                                  onClick={async () => {
                                    this.setState({ deletingCart: id, updatingCarts: true })
                                    await requestWithCredentials({ path: `/me/carts/${id}`, method: 'DELETE' })
                                    await this.props.onUpdateCarts()
                                    this.setState({ deletingCart: null, updatingCarts: false })
                                  }}
                                  label="Delete"
                                  confirmLabel={`Confirm deletion of "${name}"?`}
                                  processingLabel={'Deleting'}
                                />
                              </>
                            )}
                            <SpinnerButton
                              disabled={Boolean(this.state.cloningCartId)}
                              loading={this.state.cloningCartId === id}
                              icon={'clone'}
                              onClick={() => this.cloneCart(id)}
                            >
                              Clone
                            </SpinnerButton>
                          </>
                        )}
                      </h4>
                      <div>
                        <p style={{ display: 'flex', alignItems: 'center', gap: 16 }} className="input-layout">
                          <label htmlFor={buttonId} className="noselect">
                            Sharing enabled:
                          </label>
                          <ToggleButton
                            id={buttonId}
                            checked={isPublic}
                            disabled={this.state.settingCartPublic !== null || this.state.updatingCarts}
                            onChange={(state) => this.setCartPublic(id, state)}
                          />
                          {this.state.settingCartPublic === id ? <Spinner size="small" /> : null}
                          {this.state.publicCarts.has(id) ? (
                            <LooseCopyToClipboardButton content={publicLink} label={'Copy link'} />
                          ) : null}
                        </p>
                      </div>
                      {this.hasSpotifyStore() &&
                        (!spotifyAuthorization ? (
                          <p>
                            Grant Fomo Player access to Spotify from the{' '}
                            <a
                              style={{ textDecoration: 'underline' }}
                              onClick={this.onShowPage.bind(this, 'integrations')}
                            >
                              Integrations tab
                            </a>{' '}
                            to enable synchronization
                          </p>
                        ) : (
                          <>
                            <p className="input-layout" style={{ display: 'flex', alignItems: 'center' }}>
                              <label htmlFor={`${uuid}-sync`} className="noselect">
                                Spotify sync enabled:
                              </label>
                              <ToggleButton
                                id={`${uuid}-sync`}
                                checked={Boolean(spotifyStoreDetails)}
                                disabled={this.state.updatingCartSync !== null || this.state.updatingCarts}
                                onChange={(state) => this.setCartSync(id, state)}
                              />
                              {this.state.updatingCartSync === id ? <Spinner size="small" /> : null}
                            </p>
                            {spotifyStoreDetails && (
                              <p>
                                <LooseExternalLink href={spotifyStoreDetails.url}>Open Spotify playlist</LooseExternalLink>
                              </p>
                            )}
                          </>
                        ))}
                    </div>
                  )
                })}
              </div>
            </>
          ) : null}
          {this.state.page === 'email' ? (
            <>
              <label>
                <h4>Email address:</h4>
                <div className="input-layout">
                  <input
                    type={'email'}
                    className="text-input text-input-large text-input-dark"
                    value={this.state.email}
                    onChange={(e) => this.setState({ email: e.target.value, emailVerificationRequested: false })}
                  />
                  <SpinnerButton
                    size={'large'}
                    disabled={
                      this.state.updatingEmail ||
                      (this.props.userSettings.email === this.state.email && this.props.userSettings.emailVerified) ||
                      this.state.email === ''
                    }
                    loading={this.state.updatingEmail}
                    onClick={async () => {
                      this.setState({
                        updatingEmail: true,
                        emailVerificationRequested: true,
                        emailVerificationFailed: false,
                      })
                      try {
                        await this.props.onUpdateEmail(this.state.email)
                      } catch (e) {
                        this.setState({ emailVerificationFailed: true })
                      } finally {
                        this.setState({ updatingEmail: false })
                      }
                    }}
                  >
                    {this.state.emailVerificationFailed ||
                    (!this.props.userSettings.emailVerified &&
                      this.props.userSettings.email !== null &&
                      this.props.userSettings.email === this.state.email)
                      ? 'Resend verification'
                      : 'Update'}
                  </SpinnerButton>
                </div>
                {this.state.emailVerificationFailed ? (
                  <p>Request failed, please try again.</p>
                ) : !this.state.updatingEmail &&
                  (this.state.emailVerificationRequested ||
                    (!this.props.userSettings.emailVerified &&
                      this.props.userSettings.email !== null &&
                      this.props.userSettings.email === this.state.email)) ? (
                  <p>
                    {this.state.emailVerificationRequested ? 'Verification email sent.' : ''} Please verify your email
                    address to receive notifications.
                  </p>
                ) : null}
              </label>
              <p className="settings-email-pointer">
                Search subscriptions, artist and label notifications and audio samples are on the{' '}
                <NavLink to="/notifications/subscriptions">Notifications</NavLink> page.
              </p>
            </>
          ) : null}
          {this.state.page === 'ignores' ? (
            <>
              <h4>Artists ({this.state.artistIgnores.length})</h4>
              <ul className="no-style-list follow-list follow-list--scroll">
                {this.state.artistIgnores.map(({ name, id }) => (
                  <li key={id}>
                    <span className="button pill pill-button">
                      <span className="pill-button-contents">
                        {name}{' '}
                        <button
                          disabled={this.state.updatingArtistIgnores}
                          onClick={async () => {
                            this.setState({ updatingArtistIgnores: true })
                            await requestWithCredentials({
                              path: `/me/ignores/artists/${id}`,
                              method: 'DELETE',
                            })
                            await this.updateArtistIgnores()
                            this.setState({ updatingArtistIgnores: false })
                          }}
                        >
                          <FontAwesomeIcon icon="times-circle" />
                        </button>
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
              <h4>Labels ({this.state.labelIgnores.length})</h4>
              <ul className="no-style-list follow-list follow-list--scroll">
                {this.state.labelIgnores.map(({ name, id }) => (
                  <li key={id}>
                    <span className="button pill pill-button">
                      <span className="pill-button-contents">
                        {name}{' '}
                        <button
                          disabled={this.state.updatingLabelIgnores}
                          onClick={async () => {
                            this.setState({ updatingLabelIgnores: true })
                            await requestWithCredentials({
                              path: `/me/ignores/labels/${id}`,
                              method: 'DELETE',
                            })
                            await this.updateLabelIgnores()
                            this.setState({ updatingLabelIgnores: false })
                          }}
                        >
                          <FontAwesomeIcon icon="times-circle" />
                        </button>
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
              <h4>Artists on labels ({this.state.artistOnLabelIgnores.length})</h4>
              <ul className="no-style-list follow-list follow-list--scroll">
                {this.state.artistOnLabelIgnores.map(({ artist, label }) => (
                  <li key={`${artist.id}-${label.id}`}>
                    <span className="button pill pill-button">
                      <span className="pill-button-contents">
                        {artist.name} on ${label.name}
                        <button
                          disabled={this.state.updatingArtistOnLabelIgnores}
                          onClick={async () => {
                            this.setState({ updatingArtistOnLabelIgnores: true })
                            await requestWithCredentials({
                              path: `/me/ignores/artists-on-labels/`,
                              method: 'PATCH',
                              body: { op: 'delete', artistId: artist.id, labelId: label.id },
                            })
                            await this.updateArtistOnLabelIgnores()
                            this.setState({ updatingArtistOnLabelIgnores: false })
                          }}
                        >
                          <FontAwesomeIcon icon="times-circle" />
                        </button>
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {this.state.page === 'collection' ? (
            <>
              <p>
                New tracks: {this.props.newTracks}
                <br />
                Total: {this.props.totalTracks}
                <br />
              </p>
              <h4>Mark tracks heard</h4>
              <p>
                Danger zone! This action cannot be undone!
                <br />
              </p>
              <p className="input-layout">
                {this.markHeardButton('Tracks older than a month', '1 months')}
                {this.markHeardButton('Tracks older than two months', '2 months')}
                {this.markHeardButton('Tracks older than half a year', '6 months')}
                {this.markHeardButton('Tracks older than one year', '1 years')}
                {this.markHeardButton('Tracks older than two years', '2 years')}
              </p>
              <p className="input-layout">{this.markHeardButton('All tracks', '0')}</p>
            </>
          ) : null}
          {this.state.page === 'player' ? (
            <>
              <h4>Fast forward button behaviour</h4>
              <p>
                Configure how the next and previous media buttons on your device (keyboard, headphones, etc.) behave. In{' '}
                <em>Seek</em> mode a single press seeks within the current track and a double press skips to the next or
                previous track. In <em>Skip</em> mode a single press skips tracks. This setting is stored on this
                device, so it can be configured separately for each device you use.
              </p>
              <p style={{ display: 'flex', alignItems: 'center', gap: 16 }} className="input-layout">
                <label htmlFor="media-button-behavior" className="noselect">
                  Fast forward button behaviour:
                </label>
                <ToggleButton
                  id="media-button-behavior"
                  checked={this.state.mediaButtonBehavior === 'skip'}
                  onChange={(state) => {
                    const behavior = state ? 'skip' : 'seek'
                    localStorage.setItem('mediaButtonBehavior', behavior)
                    this.setState({ mediaButtonBehavior: behavior })
                  }}
                />
                <span className="noselect">{this.state.mediaButtonBehavior === 'skip' ? 'Skip' : 'Seek'}</span>
              </p>
              <h4>Add to cart with play/pause</h4>
              <p>
                When enabled, pressing the play/pause media button (keyboard, headphones, etc.) twice within the
                configured delay adds the currently playing track to the selected cart. These settings are stored on
                this device, so they can be configured separately for each device you use.
              </p>
              <p style={{ display: 'flex', alignItems: 'center', gap: 16 }} className="input-layout">
                <label htmlFor="play-pause-add-to-cart" className="noselect">
                  Add to cart on double press:
                </label>
                <ToggleButton
                  id="play-pause-add-to-cart"
                  checked={this.state.playPauseAddToCart}
                  onChange={(state) => {
                    localStorage.setItem('playPauseDoubleClickAddToCart', state ? 'true' : 'false')
                    this.setState({ playPauseAddToCart: state })
                  }}
                />
                <span className="noselect">{this.state.playPauseAddToCart ? 'On' : 'Off'}</span>
              </p>
              {this.state.playPauseAddToCart ? (
                <>
                  <p style={{ display: 'flex', alignItems: 'center', gap: 16 }} className="input-layout">
                    <label className="noselect">Add tracks to cart:</label>
                    <LooseCartSelector
                      carts={this.props.carts}
                      selectedCartId={this.state.playPauseAddToCartCartId}
                      onSelectCart={(cartId: string) => {
                        if (cartId) {
                          localStorage.setItem('playPauseDoubleClickCartId', cartId)
                        } else {
                          localStorage.removeItem('playPauseDoubleClickCartId')
                        }
                        this.setState({ playPauseAddToCartCartId: cartId })
                      }}
                      onCreateCartClick={async (name: string) => {
                        const created = await this.props.onCreateCart(name)
                        await this.props.onUpdateCarts()
                        return created
                      }}
                    />
                  </p>
                  <p style={{ display: 'flex', alignItems: 'center', gap: 16 }} className="input-layout">
                    <label htmlFor="play-pause-add-to-cart-delay" className="noselect">
                      Maximum delay between presses (ms):
                    </label>
                    <input
                      id="play-pause-add-to-cart-delay"
                      type="number"
                      min="100"
                      step="100"
                      value={this.state.playPauseAddToCartDelay}
                      onChange={(e) => {
                        const value = e.target.value
                        this.setState({ playPauseAddToCartDelay: value })
                        const parsed = parseInt(value, 10)
                        if (!Number.isNaN(parsed) && parsed >= 100) {
                          localStorage.setItem('playPauseDoubleClickDelay', String(parsed))
                        }
                      }}
                    />
                  </p>
                </>
              ) : null}
            </>
          ) : null}
          {this.state.page === 'integrations' ? (
            <>
              <p>
                Fomo Player can synchronize your cart contents with Spotify playlists and import followed artists as
                well as playlists from Spotify.
              </p>
              <p>
                To enable synchronization of Spotify playlists with Fomo Player carts and to export followed artists to
                Spotify, you need to grant Fomo Player read and write rights in order to create playlists for the carts
                and to manage those playlists and the artist follows in your Spotify account. If however you do not need
                the synchronization and export, or are afraid of granting write access, you can grant only read access
                to enable importing playlists and followed artists from Spotify.
              </p>
              <p>
                The authorize links below will take you to a Spotify page where you can grant the rights. After granting
                the rights, you will be taken back to Fomo Player and you can enable cart synchronization in the{' '}
                <a style={{ textDecoration: 'underline' }} onClick={this.onShowPage.bind(this, 'carts')}>
                  Carts tab
                </a>{' '}
                in the settings.
              </p>
              <h4>Spotify</h4>
              {spotifyAuthorization ? (
                <>
                  <p>
                    <SpinnerButton
                      onClick={this.onDeauthorizeSpotifyClicked.bind(this)}
                      loading={this.state.deauthorizingSpotify}
                    >
                      Revoke authorization
                    </SpinnerButton>
                    <RevokeWarning />
                  </p>
                  <h5>Re-authorize</h5>
                  <p style={{ fontSize: '75%', marginTop: 5 }}>
                    Use this if you want to enable or disable write access to Spotify playlists.
                  </p>
                  <AuthorizationButtons hasWriteAccess={spotifyAuthorization?.has_write_access} />
                  <h5>Export followed artists</h5>
                  <p>
                    <SpinnerButton
                      loading={this.state.exportingFollowedArtists}
                      onClick={async () => {
                        this.setState({ exportingFollowedArtists: true, followedArtistsExportSuccess: null })
                        try {
                          const followedArtists = await requestJSONwithCredentials<FollowRow[]>({
                            path: `/me/follows/artists`,
                            method: 'GET',
                          })

                          await requestWithCredentials({
                            path: `/stores/spotify/my-followed-artists`,
                            method: 'POST',
                            body: followedArtists
                              .filter(({ store: { name } }) => name === 'Spotify')
                              .map(({ url }) => url),
                          })
                          this.setState({ followedArtistsExportSuccess: true })
                        } catch (e) {
                          console.error('Error exporting followed artists', e)
                          this.setState({ followedArtistsExportSuccess: false })
                        } finally {
                          this.setState({ exportingFollowedArtists: false })
                        }
                      }}
                    >
                      Export followed artists to Spotify
                    </SpinnerButton>
                    {this.state.followedArtistsExportSuccess !== null && (
                      <div style={{ fontSize: '75%', marginTop: 5 }}>
                        {this.state.followedArtistsExportSuccess === true
                          ? 'Artist follows exported successfully'
                          : 'Exporting followed artists failed. Please try again.'}
                      </div>
                    )}
                  </p>
                  <h5>Import followed artists</h5>
                  <p>
                    <SpinnerButton
                      loading={this.state.importingFollowedArtists}
                      onClick={async () => {
                        this.setState({ importingFollowedArtists: true, importedArtists: [] })
                        try {
                          const followedArtists = await requestJSONwithCredentials({
                            path: `/stores/spotify/my-followed-artists`,
                            method: 'GET',
                          })

                          const importedArtists = await requestJSONwithCredentials({
                            path: `/me/follows/artists`,
                            method: 'POST',
                            body: followedArtists,
                          })
                          await this.updateArtistFollows()
                          this.setState({ importedArtists })
                        } catch (e) {
                          console.error('Error importing followed artists', e)
                          this.setState({ followedArtistsImportFailed: true })
                        } finally {
                          this.setState({ importingFollowedArtists: false })
                        }
                      }}
                    >
                      {this.state.importedArtists ? 'Refresh' : 'Import'} followed artists from Spotify
                    </SpinnerButton>
                    {this.state.followedArtistsImportFailed && (
                      <div style={{ fontSize: '75%', marginTop: 5 }}>
                        Importing followed artists failed. Please try again.
                      </div>
                    )}
                    {this.state.importedArtists.length > 0 && (
                      <h6>{this.state.importedArtists.length} artists imported:</h6>
                    )}
                    {this.state.importedArtists.map(({ name, url }) => {
                      return (
                        <LooseFollowedItem
                          disabled={this.state.updatingArtistFollows}
                          onUnfollowClick={async () => {
                            this.setState({ updatingArtistFollows: true })
                            await requestWithCredentials({
                              // TODO(types): `storeArtistId` is not defined here (the imported artists carry only name and
                            // url), so clicking unfollow throws a ReferenceError. Kept as it was.
                            // @ts-expect-error Cannot find name 'storeArtistId'
                            path: `/me/follows/artists/${storeArtistId}`,
                              method: 'DELETE',
                            })
                            await this.updateArtistFollows()
                            this.setState({ updatingArtistFollows: false })
                          }}
                          {...{ storeName: 'spotify', title: name, starred: false, url }}
                        />
                      )
                    })}
                  </p>
                  <h5>Import playlists</h5>
                  <p>
                    <SpinnerButton
                      loading={this.state.fetchingPlaylists}
                      onClick={() => {
                        this.setState({ fetchingPlaylists: true, importedPlaylists: null })
                        requestJSONwithCredentials({
                          path: `/stores/spotify/my-playlists`,
                          method: 'GET',
                        })
                          .then((playlists) => {
                            this.setState({ spotifyPlaylists: playlists })
                          })
                          .finally(() => this.setState({ fetchingPlaylists: false }))
                      }}
                    >
                      {this.state.spotifyPlaylists ? 'Refresh' : 'Get'} Spotify playlists
                    </SpinnerButton>
                    {this.state.spotifyPlaylists?.length === 0 ? (
                      <h5>No playlists found</h5>
                    ) : (
                      this.state.spotifyPlaylists && <h5>Available playlists</h5>
                    )}
                    <ul className={'no-style-list'} style={{ display: 'flex', flexWrap: 'wrap' }}>
                      {this.state.spotifyPlaylists?.map(({ id, url, name, img }) => (
                        <li key={id ?? url}>
                          <LooseImportPlaylistButton
                            id={id}
                            name={name}
                            storeName="spotify"
                            type="playlist"
                            url={url}
                            img={img}
                            loading={this.state.importingPlaylist === url}
                            disabled={this.state.importingPlaylist !== null}
                            onClick={(() => this.onImportPlaylistItemClick(url)).bind(this)}
                            data-onboarding-id="follow-item"
                          />
                        </li>
                      ))}
                    </ul>
                  </p>
                </>
              ) : (
                <>
                  <h5>Authorize</h5>
                  <AuthorizationButtons />
                  <p>
                    <strong>Note</strong>: Even when the authorization is successful, you will not be redirected back to
                    this view (this feature is work in progress). After you return to the player, just reopen the
                    Integrations tab.
                  </p>
                </>
              )}
            </>
          ) : null}
        </div>
      </div>
    )
  }

  async onDeauthorizeSpotifyClicked() {
    try {
      this.setState({ deauthorizingSpotify: true })
      await requestWithCredentials({
        method: 'DELETE',
        path: `/me/authorizations/spotify`,
      })
      this.setState({ authorizations: [] })
    } catch (e) {
      console.error('Removing authorization failed', e)
    } finally {
      this.setState({ deauthorizingSpotify: false })
    }
  }

  async onFollowItemClick(url: string | undefined, name: string, type: string) {
    try {
      this.setState({ updatingFollowWithUrl: url })
      const props = {
        body: [{ url, name }],
      }

      await requestJSONwithCredentials({
        path: `/me/follows/${type}s`,
        method: 'POST',
        ...props,
      })

      await this.updateFollows()
      if (Onboarding.active && Onboarding.isCurrentStep(Onboarding.steps.FollowButton)) {
        this.clearSearch()
        Onboarding.moveToNextWhenItemVisible(`[data-onboarding-id="follow-item"]`)
      }
    } catch (e) {
      console.error(e)
    } finally {
      this.setState({ updatingFollowWithUrl: null })
    }
  }

  getFollowItemDisabled(
    type: string,
    { id, url, storeName }: { id?: number | string; url?: string; storeName?: string },
  ) {
    if (this.state.updatingFollowWithUrl !== null) {
      return true
    }

    if (type === 'playlist') {
      return this.state.playlistFollows.some(
        ({ id: followId, playlistStoreId, storeName: followStoreName, url: followUrl }) =>
          (followId && id && String(followId) === String(id)) ||
          (playlistStoreId && id && String(playlistStoreId) === String(id)) ||
          (followUrl && url && followUrl === url) ||
          (followStoreName && storeName && followStoreName === storeName && followUrl === url),
      )
    }

    const follows = type === 'artist' ? this.state.artistFollows : this.state.labelFollows
    const storeIdProperty = type === 'artist' ? 'storeArtistId' : 'storeLabelId'
    return follows.some((follow) => {
      const followStoreName = follow.store?.name
      const followStoreId = follow[storeIdProperty]
      return (
        (follow.url && url && follow.url === url) ||
        (followStoreId && id && String(followStoreId) === String(id)) ||
        (followStoreName &&
          storeName &&
          followStoreName === storeName &&
          followStoreId &&
          id &&
          String(followStoreId) === String(id))
      )
    })
  }

  async onImportPlaylistItemClick(url: string) {
    this.setState({ importingPlaylist: url })
    try {
      await requestJSONwithCredentials({
        url: `${apiURL}/me/carts`,
        method: 'POST',
        body: { url },
      })
      await this.props.onUpdateCarts()
      this.setState({ importedPlaylists: [...this.state.importedPlaylists!, url] })
    } catch (e) {
      console.error('Error importing playlist', e)
      throw e
    } finally {
      this.setState({ importingPlaylist: null })
    }
  }
}

export default withRouter(Settings)
