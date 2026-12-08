import React, { Component } from 'react'
import { NavLink, Link } from 'react-router-dom'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import './NotificationsPage.css'
import {
  deleteAudioSample,
  loadAudioSamples,
  loadNotificationEvents,
  loadSampleMatches,
  loadSimilarToSample,
  markAllNotificationsRead,
  uploadAudioSample,
} from './audioSamplesApi'
import { requestWithCredentials } from './request-json-with-credentials'
import { formatSeconds, formatTempo, matchedAtInTrack } from './abTiming'
import { matchStrength, matchStrengthTitle } from './matchStrength'
import { groupSubscriptions, visibleSubscriptions, type SubscriptionEntry } from './subscriptions'
import SearchBar from './SearchBar'
import './FollowedItem.css'
import { sampleAsTrack, samplesSource } from './playQueue'
import GlobalSearchBarComponent from './GlobalSearchBar'
import { searchTermsToString } from './searchTerms'
import Track from './Track'
import SpinnerButton from './SpinnerButton'
import './Tracks.css'
import './Track.css'
import type { CartRecord, Follows, TrackRow } from './App'
import type { PlaySource, PlayingFrom } from './playQueue'
import type { SearchTerm } from './searchTerms'
import type { EntityClickHandler } from './trackFunctions'
import type {
  NotificationAudioSample,
  NotificationEvent,
  NotificationEventReason,
  Cart,
  SampleFollowSuggestion,
  SampleMatch,
  SampleSimilarResponse,
  SearchNotification,
  StoreDetails,
  Track as TrackData,
} from 'fomoplayer_shared/types'

// TODO(types): GlobalSearchBar is still JavaScript, so its props are inferred as all required; remove the cast when it is
// typed.
const GlobalSearchBar = GlobalSearchBarComponent as unknown as React.ComponentType<Record<string, unknown>>

export const activitySource: PlaySource = { key: 'activity', label: 'Notifications · Activity', path: '/notifications/activity' }
const matchesSource = (sample: NotificationAudioSample): PlaySource => ({
  key: `matches:${sample.id}`,
  label: `Samples · ${sample.filename}`,
  path: '/notifications/samples',
})
const similarSource = (sample: NotificationAudioSample): PlaySource => ({
  key: `similar:${sample.id}`,
  label: `Sounds like · ${sample.filename}`,
  path: '/notifications/samples',
})

const TABS = [
  { key: 'activity', label: 'Activity' },
  { key: 'samples', label: 'Samples' },
  { key: 'subscriptions', label: 'Subscriptions' },
]

const matchCountText = (count: number) => (count ? `${count} match${count === 1 ? '' : 'es'}` : 'No match yet')

const reasonText = (reason: NotificationEventReason) => {
  if (reason.type === 'sample') return `Sample match · ${reason.filename}`
  const match = reason.text?.match(/^(artist|label):\d+$/)
  if (match) return `${match[1] === 'artist' ? 'Artist' : 'Label'} · ${reason.displayName}`
  return `Search · ${reason.displayName || reason.text}`
}

const reasonIcon = (reason: NotificationEventReason) => {
  if (reason.type === 'sample') return 'wave-square'
  const match = reason.text?.match(/^(artist|label):\d+$/)
  if (match) return match[1] === 'artist' ? 'user' : 'record-vinyl'
  return 'magnifying-glass'
}

const arrivedText = (createdAt: string) => {
  const days = Math.floor((Date.now() - new Date(createdAt).getTime()) / (24 * 3600 * 1000))
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`
}

// A match row plays the match's preview from where the sample matched it.
const matchAsAbTrack = (match: SampleMatch, sample: NotificationAudioSample) => ({
  ...match,
  abPair: {
    sampleId: sample.id,
    previewId: match.match.previewId,
    offsetSeconds: match.match.offsetSeconds,
    tempoFactor: match.match.tempoFactor,
  },
})

const matchPreviewStartMs = (match: SampleMatch) =>
  match.previews?.find(({ id }) => String(id) === String(match.match.previewId))?.start_ms ?? 0

// A row of the sample tables (Matches, Sounds like): the track with what its Track row shows besides it.
interface SampleRow {
  key: number | string
  track: TrackData
  heard: string | null | undefined
  why?: React.ReactNode
  similarity?: number
  onPlay: () => void
  onMarkHeard: () => void
}

type PlayHandler = (track: TrackRow, playingFrom: PlayingFrom<TrackRow>) => unknown

export interface NotificationsPageProps {
  visible?: boolean
  tab: string
  currentTrackId?: number | string
  unreadCount: number
  onUnreadChanged: () => unknown
  onPlay: PlayHandler
  notifications: SearchNotification[]
  stores: StoreDetails[]
  emailVerified: boolean
  onRequestNotificationUpdate: (operations: { op: 'add' | 'remove'; storeName: string; text: string }[]) => unknown
  onFollowsChanged?: () => unknown
  carts: CartRecord[]
  follows?: Follows
  processingCart?: boolean
  processingTrack?: number | string | null
  onMarkHeard?: (track: TrackRow) => unknown
  onCartButtonClick: (trackId: number | string, cartId: number, inCart: boolean) => unknown
  onCreateCartClick: (name: string) => Promise<Cart | undefined>
  onMarkPurchased: (trackId: number | string) => unknown
  onAddEntityToSearch?: EntityClickHandler
  style?: React.CSSProperties
}

interface NotificationsPageState {
  events: NotificationEvent[] | null
  samples: NotificationAudioSample[] | null
  selectedSampleId: number | null
  // Matches or Sounds like, for the open sample
  samplesView: 'matches' | 'similar'
  matches: SampleMatch[] | null
  similar: SampleSimilarResponse | null
  uploading: boolean
  uploadError: string | null
  followed: Record<string, boolean>
  following: string | null
  newSearchTerms: SearchTerm[]
  newSearchInput: string
  newSearchKey: number
  addingSearch: boolean
  subscriptionFilterOpen: boolean
  subscriptionFilter: string
  expandedGroups: Record<string, boolean>
  cartFilter: string
}

class NotificationsPage extends Component<NotificationsPageProps, NotificationsPageState> {
  scrollToSampleId: number | null | undefined
  handledSampleLink: string | undefined
  fileInput: HTMLInputElement | null | undefined
  subscriptionFilterContainer: HTMLDivElement | null | undefined

  constructor(props: NotificationsPageProps) {
    super(props)
    this.state = {
      events: null,
      samples: null,
      selectedSampleId: null,
      // Matches or Sounds like, for the open sample
      samplesView: 'matches',
      matches: null,
      similar: null,
      uploading: false,
      uploadError: null,
      followed: {},
      // `${type}:${id}` of the suggestion being followed
      following: null,
      newSearchTerms: [],
      newSearchInput: '',
      // Bumped to empty the search bar after a search is added (it keeps its own typed text)
      newSearchKey: 0,
      addingSearch: false,
      subscriptionFilterOpen: false,
      subscriptionFilter: '',
      expandedGroups: {},
      cartFilter: '',
    }
  }

  componentDidUpdate(prevProps: NotificationsPageProps, prevState: NotificationsPageState) {
    // A link to a sample (?sample=<id>) opened it: bring its row into view once it has rendered
    if (this.scrollToSampleId) {
      const row = document.getElementById(`notifications-sample-${this.scrollToSampleId}`)
      if (row) {
        this.scrollToSampleId = null
        row.scrollIntoView({ block: 'start' })
      }
    }
    if (prevProps.tab !== this.props.tab || (!prevProps.visible && this.props.visible)) this.loadTab()
    // The rows carry their carts: reload them when a cart changes, from a row or from the player above the page
    else if (this.props.tab === 'activity' && prevProps.carts !== this.props.carts) this.loadTab()
    // The filter pill turned into its field: type straight away
    if (this.state.subscriptionFilterOpen && !prevState.subscriptionFilterOpen) {
      this.subscriptionFilterContainer?.querySelector('input')?.focus()
    }
  }

  closeSubscriptionFilter() {
    this.setState({ subscriptionFilterOpen: false, subscriptionFilter: '' })
  }

  componentDidMount() {
    this.loadTab()
  }


  async loadTab() {
    if (!this.props.visible) return
    try {
      if (this.props.tab === 'activity') {
        this.setState({ events: await loadNotificationEvents() })
      } else if (this.props.tab === 'samples') {
        await this.loadSamples()
      }
    } catch (e) {
      console.error('Failed to load notifications', e)
    }
  }

  // The sample a link asks for (/notifications/samples?sample=<id>), once per link and only when it is the user's
  linkedSampleId(samples: NotificationAudioSample[]) {
    const requested = new URLSearchParams(window.location.search).get('sample')
    if (!requested || requested === this.handledSampleLink) return null
    this.handledSampleLink = requested
    return samples.find(({ id }) => String(id) === requested)?.id ?? null
  }

  async loadSamples() {
    const samples = await loadAudioSamples()
    const linked = this.linkedSampleId(samples)
    const current = this.state.selectedSampleId
    // Keep the open sample open; otherwise all stay closed until the user (or a link) opens one
    const selectedSampleId = linked ?? (samples.some(({ id }) => id === current) ? current : null)
    if (linked !== null) this.scrollToSampleId = linked
    this.setState({ samples })
    if (selectedSampleId !== current || this.state.matches === null) await this.selectSample(selectedSampleId)
  }

  async selectSample(sampleId: number | null) {
    this.setState({ selectedSampleId: sampleId, samplesView: 'matches', matches: null, similar: null })
    if (!sampleId) return
    const [matches, similar] = await Promise.all([loadSampleMatches(sampleId), loadSimilarToSample(sampleId)])
    if (this.state.selectedSampleId === sampleId) this.setState({ matches, similar })
  }

  // Opening a sample closes the open one; opening the open one closes it
  toggleSample(sampleId: number) {
    if (sampleId === this.state.selectedSampleId) {
      this.setState({ selectedSampleId: null, matches: null, similar: null })
    } else {
      this.selectSample(sampleId)
    }
  }

  playEvent(event: NotificationEvent) {
    const tracks = this.state.events!.map(({ track }) => track).filter(Boolean) as TrackData[]
    this.props.onPlay(event.track!, { source: activitySource, tracks })
    // Playing reads the event; show it straight away and let the bell catch up once the heard report lands
    this.setState({
      events: this.state.events!.map((e) => (e.track?.id === event.track!.id ? { ...e, read: true } : e)),
    })
    setTimeout(() => this.props.onUnreadChanged(), 1500)
  }

  async markAllRead() {
    await markAllNotificationsRead()
    this.setState({ events: (this.state.events || []).map((e) => ({ ...e, read: true })) })
    this.props.onUnreadChanged()
  }

  playMatch(match: SampleMatch, sample: NotificationAudioSample) {
    const tracks = this.state.matches!.map((m) => matchAsAbTrack(m, sample))
    this.props.onPlay(matchAsAbTrack(match, sample), { source: matchesSource(sample), tracks })
    this.setState({ matches: this.state.matches!.map((m) => (m.id === match.id ? { ...m, unread: false } : m)) })
    setTimeout(() => this.props.onUnreadChanged(), 1500)
  }

  // Marking a match heard reads its notification too, as in Activity
  markMatchHeard(match: SampleMatch) {
    if (!match.unread && match.heard) return
    this.props.onMarkHeard?.(match)
    const heard = new Date().toISOString()
    this.setState({
      matches: this.state.matches!.map((m) =>
        m.match.previewId === match.match.previewId ? { ...m, unread: false, heard: m.heard || heard } : m,
      ),
    })
    setTimeout(() => this.props.onUnreadChanged(), 1500)
  }

  playSimilar(track: TrackData, sample: NotificationAudioSample) {
    this.props.onPlay(track, { source: similarSource(sample), tracks: this.state.similar!.tracks })
  }

  markSimilarHeard(track: TrackData) {
    if (track.heard) return
    this.props.onMarkHeard?.(track)
    const heard = new Date().toISOString()
    const { similar } = this.state
    this.setState({
      similar: { ...similar!, tracks: similar!.tracks.map((t) => (t.id === track.id ? { ...t, heard } : t)) },
    })
  }

  playSample(sample: NotificationAudioSample) {
    this.props.onPlay(sampleAsTrack(sample), { source: samplesSource, tracks: this.state.samples!.map(sampleAsTrack) })
  }

  // The error is shown inline: a blocking alert() paused the playing track in Safari.
  async upload(file: File | undefined) {
    if (!file) return
    this.setState({ uploading: true, uploadError: null })
    try {
      await uploadAudioSample(file)
      await this.loadSamples()
    } catch (e) {
      console.error('Failed to upload audio sample', e)
      this.setState({ uploadError: `Failed to upload ${file.name}: ${(e as Error).message}` })
    } finally {
      this.setState({ uploading: false })
    }
  }

  renderEmailRequired(what: string) {
    return (
      <p className="notifications-email-required" role="note">
        <FontAwesomeIcon icon="circle-exclamation" /> {what} need a verified email address. Set it in{' '}
        <Link to="/settings/email">Settings › Email</Link>.
      </p>
    )
  }

  async remove(sample: NotificationAudioSample) {
    if (!window.confirm(`Delete ${sample.filename}?`)) return
    await deleteAudioSample(sample.id)
    await this.loadSamples()
  }

  async follow({ type, id }: SampleFollowSuggestion) {
    const key = `${type}:${id}`
    this.setState({ following: key })
    try {
      await requestWithCredentials({
        path: `/me/follows/${type}s`,
        method: 'POST',
        headers: { 'content-type': `application/vnd.multi-store-player.${type}-ids+json` },
        body: [id],
      })
      // A followed artist or label is no longer suggested
      this.setState({ followed: { ...this.state.followed, [key]: true } })
      this.props.onFollowsChanged?.()
    } catch (e) {
      console.error('Following a suggestion failed', e)
    } finally {
      this.setState({ following: null })
    }
  }

  // The Activity toolbar control, shown in the tab bar like the cart controls above the cart track list
  renderMarkAllHeard() {
    const { events } = this.state
    const unread = (events || []).filter(({ read }) => !read).length
    return (
      <button
        type="button"
        className="button button-push_button button-push_button-small button-push_button-primary notifications-mark-all-heard"
        disabled={unread === 0}
        onClick={() => this.markAllRead()}
      >
        Mark all heard
      </button>
    )
  }

  // Marking a row heard (the New cell or Mark as heard) reads its notifications too
  markEventHeard(trackId: number | string) {
    const event = (this.state.events || []).find(({ track }) => track?.id === trackId)
    if (!event) return
    this.props.onMarkHeard?.(event.track!)
    const heard = new Date().toISOString()
    this.setState({
      events: this.state.events!.map((e) =>
        e.track?.id === trackId ? { ...e, read: true, track: { ...e.track!, heard: e.track!.heard || heard } } : e,
      ),
    })
    setTimeout(() => this.props.onUnreadChanged(), 1500)
  }

  renderActivity() {
    const { events } = this.state
    if (events === null) return <p className="notifications-hint">Loading…</p>
    const carts = this.props.carts || []
    const defaultCart = carts.find(({ isDefault }) => isDefault)
    const stores = this.props.stores || []
    const storeSlugs = stores.map(({ storeName }) => storeName.toLowerCase())
    const rows = events.filter(({ track }) => track) as (NotificationEvent & { track: TrackData })[]
    return (
      <>
        {events.length === 0 ? (
          <p className="notifications-empty">
            Nothing yet. New tracks for your <Link to="/notifications/subscriptions">subscriptions</Link> and matches
            for your <Link to="/notifications/samples">audio samples</Link> appear here.
          </p>
        ) : (
          // The same table, rows and cells as the main track list, with the reason in its own Why column
          <table className="tracks-table notifications-activity">
            <thead className="noselect tracks-table-header">
              <tr className="noselect tracks-table-header-columns">
                <th className="new-cell tracks-cell">
                  <div className="new-cell-content track-table-cell">New</div>
                </th>
                <th className="track-details tracks-cell">
                  <div className="track-details-left track-details-content">
                    <div className="artist-cell track-table-cell text-header-cell">Artist</div>
                    <div className="title-cell track-table-cell text-header-cell">Title</div>
                    <div className="label-cell track-table-cell text-header-cell">Label</div>
                  </div>
                  <div className="track-details-center track-details-content">
                    <div className="arrived-cell track-table-cell text-header-cell">Arrived</div>
                  </div>
                  <div className="track-details-right track-details-content">
                    <div className="genre-cell track-table-cell">Genre</div>
                    <div className="bpm-cell track-table-cell">BPM</div>
                    <div className="key-cell track-table-cell">Key</div>
                  </div>
                </th>
                <th className="why-cell why-cell--column tracks-cell">
                  <div className="track-table-cell text-header-cell">Why</div>
                </th>
                <th className="follow-ignore-cart-cell tracks-cell">
                  <div className="score-cell track-table-cell" />
                  <div className="cart-cell track-table-cell">Cart</div>
                </th>
                <th className="open-share-cell tracks-cell">
                  <div className="open-cell track-table-cell">Open</div>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((event, index) => {
                const { track } = event
                const trackCarts = (track.carts || []).filter(Boolean)
                const inCarts = carts.filter((cart) => trackCarts.some(({ uuid }) => uuid === cart.uuid))
                const previews = (track.previews || []).filter(({ store }) => storeSlugs.includes(store))
                const play = () => this.playEvent(event)
                return (
                  <Track
                    key={event.id}
                    mode="app"
                    listState="notifications"
                    id={track.id}
                    index={index}
                    title={track.title}
                    version={track.version}
                    artists={track.artists || []}
                    remixers={track.remixers || []}
                    labels={track.labels || []}
                    released={track.released}
                    keys={track.keys || []}
                    bpms={Array.from(new Set((track.stores || []).map(({ bpm }) => bpm)))}
                    genres={track.genres || []}
                    // TODO(types): notification events carry no score
                    score={(track as { score?: number }).score}
                    trackStores={track.stores || []}
                    stores={stores}
                    // Read notifications show as heard: the New cell follows the notification, not the play history
                    heard={event.read ? track.heard || event.createdAt : null}
                    arrived={arrivedText(event.createdAt)}
                    why={
                      <span className="why" title={reasonText(event.reason)}>
                        <FontAwesomeIcon className="why_icon" icon={reasonIcon(event.reason)} />
                        <span className="why_text">{reasonText(event.reason)}</span>
                      </span>
                    }
                    playing={this.props.currentTrackId === track.id}
                    carts={carts}
                    cartFilter={this.state.cartFilter}
                    defaultCartId={defaultCart?.id}
                    inDefaultCart={defaultCart ? trackCarts.some(({ uuid }) => uuid === defaultCart.uuid) : false}
                    inCarts={inCarts}
                    processingCart={this.props.processingCart}
                    processingTrack={this.props.processingTrack}
                    follows={this.props.follows}
                    noPreviews={previews.every(({ url, store }) => !url && store !== 'bandcamp')}
                    popupAbove={rows.length > 10 && rows.length - index < 10}
                    onClick={play}
                    onDoubleClick={play}
                    onTouchTap={play}
                    onMarkHeardButtonClick={(trackId) => this.markEventHeard(trackId)}
                    onCartButtonClick={this.props.onCartButtonClick}
                    onCreateCartClick={this.props.onCreateCartClick}
                    onMarkPurchasedButtonClick={this.props.onMarkPurchased}
                    onCartFilterChange={(cartFilter) => this.setState({ cartFilter })}
                    onAddEntityToSearch={this.props.onAddEntityToSearch}
                  />
                )
              })}
            </tbody>
          </table>
        )}
      </>
    )
  }

  renderSamples() {
    const { samples, selectedSampleId } = this.state
    if (samples === null) return <p className="notifications-hint">Loading…</p>
    return (
      <>
        <h4 className="notifications-section-title">Audio sample uploads</h4>
        <p className="notifications-hint">
          You get an email when a track matching one of your samples is found or added. Open a sample to see its matches
          right underneath it.
        </p>
        {this.props.emailVerified ? null : this.renderEmailRequired('Sample uploads')}
        {/* A real button, so it takes the buttons' own disabled style; it opens the hidden file input */}
        <input
          ref={(input) => (this.fileInput = input)}
          type="file"
          accept=".wav,.mp3,audio/wav,audio/mpeg"
          style={{ display: 'none' }}
          disabled={this.state.uploading || !this.props.emailVerified}
          onChange={(e) => {
            this.upload(e.target.files![0])
            e.target.value = ''
          }}
        />
        <button
          type="button"
          className="button button-push_button button-push_button-small button-push_button-primary notifications-upload"
          disabled={this.state.uploading || !this.props.emailVerified}
          onClick={() => this.fileInput?.click()}
        >
          <FontAwesomeIcon icon="upload" /> {this.state.uploading ? 'Uploading…' : 'Upload Audio Sample'}
        </button>
        {this.state.uploadError ? (
          <p className="notifications-error" role="alert">
            {this.state.uploadError}
          </p>
        ) : null}
        {samples.length === 0 ? (
          <p className="notifications-empty">No audio samples uploaded yet.</p>
        ) : (
          <ul className="no-style-list notifications-samples">
            {samples.map((sample) => this.renderSample(sample, sample.id === selectedSampleId))}
          </ul>
        )}
      </>
    )
  }

  // One sample: a header row that opens its content right underneath it. The header's first child is a real button
  // covering the whole row, so a click anywhere but play, the view toggle and delete opens or closes the sample
  // without nesting buttons.
  renderSample(sample: NotificationAudioSample, open: boolean) {
    const contentId = `notifications-sample-content-${sample.id}`
    return (
      <li key={sample.id} id={`notifications-sample-${sample.id}`} className="notifications-sample">
        <div className={`notifications-sample_header${open ? ' notifications-sample_header--open' : ''}`}>
          <button
            type="button"
            className="notifications-sample_toggle"
            aria-expanded={open ? 'true' : 'false'}
            aria-controls={open ? contentId : undefined}
            aria-label={`${open ? 'Hide' : 'Show'} matches for ${sample.filename}`}
            onClick={() => this.toggleSample(sample.id)}
          />
          <button
            type="button"
            className="notifications-sample_play"
            aria-label={`Play ${sample.filename}`}
            onClick={() => this.playSample(sample)}
          >
            <FontAwesomeIcon icon={this.props.currentTrackId === `sample-${sample.id}` ? 'volume-up' : 'play'} />
          </button>
          <span className="notifications-sample_info">
            <span className="notifications-sample_name">{sample.filename}</span>
            <span className="notifications-sample_meta">
              <span className="notifications-sample_added">
                Added {new Date(sample.createdAt).toISOString().slice(0, 10)}
              </span>
              <span className="notifications-sample_count">{matchCountText(sample.matchCount)}</span>
            </span>
          </span>
          {open ? this.renderSampleViews(sample) : null}
          <button
            type="button"
            className="notifications-sample_delete"
            aria-label={`Delete ${sample.filename}`}
            onClick={() => this.remove(sample)}
          >
            <FontAwesomeIcon icon="trash-can" />
          </button>
          <span className="notifications-sample_divider" aria-hidden="true" />
          <FontAwesomeIcon
            className="notifications-sample_chevron"
            icon={open ? 'chevron-up' : 'chevron-down'}
            aria-hidden="true"
          />
        </div>
        {open ? (
          <div id={contentId} className="notifications-sample_content">
            {this.state.samplesView === 'similar'
              ? this.renderSimilar(sample, this.state.similar)
              : this.renderMatches(sample, this.state.matches)}
          </div>
        ) : null}
      </li>
    )
  }

  // Matches / Sounds like: the select-button tab row, in the open sample's header
  renderSampleViews(sample: NotificationAudioSample) {
    const views: { key: 'matches' | 'similar'; label: string }[] = [
      { key: 'matches', label: `Matches · ${sample.matchCount ?? 0}` },
      {
        key: 'similar',
        label: this.state.similar?.tracks?.length ? `Sounds like · ${this.state.similar.tracks.length}` : 'Sounds like',
      },
    ]
    return (
      <div
        className="select-button--container notifications-sample_views"
        role="group"
        aria-label={`Show for ${sample.filename}`}
      >
        {views.map(({ key, label }) => {
          const active = this.state.samplesView === key
          return (
            <button
              key={key}
              type="button"
              aria-pressed={active ? 'true' : 'false'}
              className={`select_button-button notifications-sample_view${active ? ' select_button-button__active' : ''}`}
              onClick={() => this.setState({ samplesView: key })}
            >
              {label}
            </button>
          )
        })}
      </div>
    )
  }

  renderMatches(sample: NotificationAudioSample, matches: SampleMatch[] | null) {
    if (matches === null) return <p className="notifications-hint">Loading…</p>
    if (matches.length === 0) {
      return (
        <p className="notifications-empty">
          No match yet. New tracks are checked against this sample as they arrive — see Sounds like.
        </p>
      )
    }
    // A two-part pill: how strong the match is on the left, as it matters most (the score is in its tooltip), then
    // where in the track and at what tempo the sample was found. On a phone it reads "Good match at 2:44 · ±0.0 %".
    const matchInfo = (match: SampleMatch) => {
      const { level, label } = matchStrength(match.match.score)
      const at = formatSeconds(matchedAtInTrack(match.match.offsetSeconds, matchPreviewStartMs(match)))
      return (
        <span className={`why notifications-match_info notifications-match_info--${level}`}>
          <span className="notifications-match_strength" title={matchStrengthTitle(match.match.score)}>
            {label}
            <span className="notifications-match_strength-noun"> match</span>
          </span>
          <span className="notifications-match_details" title={`Matched at ${at}, tempo ${formatTempo(match.match.tempoFactor)}`}>
            <span className="matched-at">at {at}</span>
            {' · '}
            <span className="tempo">{formatTempo(match.match.tempoFactor)}</span>
          </span>
        </span>
      )
    }
    return this.renderSampleTrackTable({
      className: 'notifications-matches',
      label: `Matches for ${sample.filename}`,
      whyHeader: 'Match',
      rows: matches.map((match) => ({
        key: match.match.previewId,
        track: match,
        // An unread match shows as new, like an unread notification in Activity
        heard: match.unread ? null : match.heard || match.match.matchedAt,
        why: matchInfo(match),
        onPlay: () => this.playMatch(match, sample),
        onMarkHeard: () => this.markMatchHeard(match),
      })),
    })
  }

  // The table, rows and cells of the main track list, for a sample's Matches and Sounds like. Rows are
  // { key, track, heard, why?, similarity?, onPlay, onMarkHeard }; whyHeader adds the Why column (Activity's).
  renderSampleTrackTable({
    className,
    label,
    rows,
    whyHeader,
    scoreHeader = '',
  }: {
    className: string
    label: string
    rows: SampleRow[]
    whyHeader?: string
    scoreHeader?: string
  }) {
    const carts = this.props.carts || []
    const defaultCart = carts.find(({ isDefault }) => isDefault)
    const stores = this.props.stores || []
    const storeSlugs = stores.map(({ storeName }) => storeName.toLowerCase())
    return (
      <table className={`tracks-table notifications-sample_tracks ${className}`} aria-label={label}>
        <thead className="noselect tracks-table-header">
          <tr className="noselect tracks-table-header-columns">
            <th className="new-cell tracks-cell">
              <div className="new-cell-content track-table-cell">New</div>
            </th>
            <th className="track-details tracks-cell">
              <div className="track-details-left track-details-content">
                <div className="artist-cell track-table-cell text-header-cell">Artist</div>
                <div className="title-cell track-table-cell text-header-cell">Title</div>
                <div className="label-cell track-table-cell text-header-cell">Label</div>
              </div>
              <div className="track-details-center track-details-content">
                <div className="released-cell track-table-cell text-header-cell">Released</div>
              </div>
              <div className="track-details-right track-details-content">
                <div className="genre-cell track-table-cell">Genre</div>
                <div className="bpm-cell track-table-cell">BPM</div>
                <div className="key-cell track-table-cell">Key</div>
              </div>
            </th>
            {whyHeader ? (
              <th className="why-cell why-cell--column tracks-cell">
                <div className="track-table-cell text-header-cell">{whyHeader}</div>
              </th>
            ) : null}
            <th className="follow-ignore-cart-cell tracks-cell">
              <div className="score-cell track-table-cell">{scoreHeader}</div>
              <div className="cart-cell track-table-cell">Cart</div>
            </th>
            <th className="open-share-cell tracks-cell">
              <div className="open-cell track-table-cell">Open</div>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, track, heard, why, similarity, onPlay, onMarkHeard }, index) => {
            const trackCarts = (track.carts || []).filter(Boolean)
            const inCarts = carts.filter((cart) => trackCarts.some(({ uuid }) => uuid === cart.uuid))
            const previews = (track.previews || []).filter(({ store }) => storeSlugs.includes(store))
            return (
              <Track
                key={key}
                mode="app"
                listState="search"
                id={track.id}
                index={index}
                title={track.title}
                version={track.version}
                artists={track.artists || []}
                remixers={track.remixers || []}
                labels={track.labels || []}
                released={track.released}
                releases={track.releases}
                published={track.published}
                added={track.added}
                keys={track.keys || []}
                bpms={Array.from(new Set((track.stores || []).map(({ bpm }) => bpm)))}
                genres={track.genres || []}
                similarity={similarity}
                why={why}
                trackStores={track.stores || []}
                stores={stores}
                heard={heard}
                playing={this.props.currentTrackId === track.id}
                carts={carts}
                cartFilter={this.state.cartFilter}
                defaultCartId={defaultCart?.id}
                inDefaultCart={defaultCart ? trackCarts.some(({ uuid }) => uuid === defaultCart.uuid) : false}
                inCarts={inCarts}
                processingCart={this.props.processingCart}
                processingTrack={this.props.processingTrack}
                follows={this.props.follows}
                noPreviews={previews.every(({ url, store }) => !url && store !== 'bandcamp')}
                popupAbove={rows.length > 10 && rows.length - index < 10}
                onClick={onPlay}
                onDoubleClick={onPlay}
                onTouchTap={onPlay}
                onMarkHeardButtonClick={onMarkHeard}
                onCartButtonClick={this.props.onCartButtonClick}
                onCreateCartClick={this.props.onCreateCartClick}
                onMarkPurchasedButtonClick={this.props.onMarkPurchased}
                onCartFilterChange={(cartFilter) => this.setState({ cartFilter })}
                onAddEntityToSearch={this.props.onAddEntityToSearch}
              />
            )
          })}
        </tbody>
      </table>
    )
  }

  renderSimilar(sample: NotificationAudioSample, similar: SampleSimilarResponse | null) {
    if (similar === null) return <p className="notifications-hint">Loading…</p>
    if (similar.pending || similar.tracks.length === 0) {
      return <p className="notifications-empty">Similar tracks appear once the sample has been analysed.</p>
    }
    const follow = similar.follow.filter(({ type, id }) => !this.state.followed[`${type}:${id}`])
    const followGroups = [
      { type: 'artist', title: 'Artists' },
      { type: 'label', title: 'Labels' },
    ]
      .map((group) => ({ ...group, entities: follow.filter(({ type }) => type === group.type) }))
      .filter(({ entities }) => entities.length > 0)
    return (
      <>
        {/* As a similarity search (track:~<id>) lists its results: Diff is the audio distance */}
        {this.renderSampleTrackTable({
          className: 'notifications-similar',
          label: `Sounds like ${sample.filename}`,
          scoreHeader: 'Diff',
          rows: similar.tracks.map((track) => ({
            key: track.id,
            track,
            heard: track.heard,
            // The API sends 1 − distance
            similarity: 1 - track.similarity!,
            onPlay: () => this.playSimilar(track, sample),
            onMarkHeard: () => this.markSimilarHeard(track),
          })),
        })}
        {followGroups.length === 0 ? null : (
          <div className="notifications-follow">
            <h5 className="notifications-follow-title">Follow to catch it</h5>
            <p className="notifications-hint">
              New releases from followed artists and labels are checked against this sample. Ones you already follow are
              not suggested.
            </p>
            {followGroups.map(({ type, title, entities }) => (
              <section key={type} className="notifications-follow-group">
                <h6 className="notifications-follow-group-title">{title}</h6>
                <ul className="no-style-list notifications-follow-list">
                  {entities.map((entity) => (
                    <li key={`${entity.type}:${entity.id}`}>
                      <SpinnerButton
                        type="button"
                        size="large"
                        icon="heart"
                        loading={this.state.following === `${entity.type}:${entity.id}`}
                        disabled={this.state.following !== null}
                        onClick={() => this.follow(entity)}
                      >
                        Follow {entity.name}{' '}
                        <span className="notifications-follow-count">
                          · {entity.count} similar track{entity.count === 1 ? '' : 's'}
                        </span>
                      </SpinnerButton>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </>
    )
  }

  // The search as the top bar would serialise it: entity pills become artist:<id> / label:<id> and the like.
  newSearchText(committedTerms: SearchTerm[] = this.state.newSearchTerms, inputValue: string = this.state.newSearchInput) {
    const typed = inputValue.trim() ? [{ type: 'text', value: inputValue.trim() }] : []
    return searchTermsToString([...committedTerms, ...typed])
  }

  // artist: / label: typed but not yet picked from the matches; it would only be added as plain text
  hasUnresolvedEntity(text: string = this.state.newSearchInput) {
    return /(^|\s)(artist|label):(?!\d+(\s|$))/i.test(text.trim())
  }

  async addSearch(text: string = this.newSearchText()) {
    if (!text || !this.props.emailVerified || this.state.addingSearch || this.hasUnresolvedEntity(text)) return
    this.setState({ addingSearch: true })
    try {
      await this.props.onRequestNotificationUpdate(
        this.props.stores.map(({ storeName }) => ({ op: 'add', storeName, text })),
      )
      this.setState({ newSearchTerms: [], newSearchInput: '', newSearchKey: this.state.newSearchKey + 1 })
    } finally {
      this.setState({ addingSearch: false })
    }
  }

  renderSubscriptions() {
    const groups = groupSubscriptions(this.props.notifications)
    const filter = this.state.subscriptionFilter
    // A group of subscriptions as pills, like the follows in Settings › Following, with Show all past the first ones
    const group = (key: string, title: string, items: SubscriptionEntry[], emptyText: string) => {
      const { shown, matchingCount, totalCount, canExpand } = visibleSubscriptions(items, {
        filter,
        expanded: this.state.expandedGroups[key],
      })
      if (filter && matchingCount === 0) return null
      return (
        <section className="notifications-subscription-group" key={key} data-group={key}>
          <h4 className="notifications-section-title">
            {title}{' '}
            <span className="notifications-subscription-count">
              {filter ? `${matchingCount} of ${totalCount}` : totalCount}
            </span>
          </h4>
          {items.length === 0 ? (
            <p className="notifications-hint">{emptyText}</p>
          ) : (
            <ul className="no-style-list notifications-subscription-pills">
              {shown.map((item) => (
                <li key={item.text} className="notifications-subscription">
                  <span className="button pill pill-button">
                    <span className="pill-button-contents">
                      <NavLink to={`/search/?q=${encodeURIComponent(item.text)}`} className="notifications-subscription-name">
                        {item.displayName}
                      </NavLink>{' '}
                      {/* Like the bell on a followed artist: shows the state, and on hover the one a click switches to */}
                      <button
                        type="button"
                        className="followed-item_bell followed-item_bell--on"
                        aria-pressed="true"
                        aria-label={`Unsubscribe from ${item.displayName}`}
                        title={`Unsubscribe from ${item.displayName}`}
                        onClick={() =>
                          this.props.onRequestNotificationUpdate(
                            item.storeNames.map((storeName) => ({ op: 'remove', storeName, text: item.text })),
                          )
                        }
                      >
                        <FontAwesomeIcon className="followed-item_bell-current" icon="bell" />
                        <FontAwesomeIcon className="followed-item_bell-next" icon="bell-slash" />
                      </button>
                    </span>
                  </span>
                </li>
              ))}
              {canExpand || this.state.expandedGroups[key] ? (
                <li>
                  <button
                    type="button"
                    className="notifications-pill-toggle"
                    aria-expanded={this.state.expandedGroups[key] ? 'true' : 'false'}
                    onClick={() =>
                      this.setState({
                        expandedGroups: { ...this.state.expandedGroups, [key]: !this.state.expandedGroups[key] },
                      })
                    }
                  >
                    {this.state.expandedGroups[key] ? 'Show fewer' : `Show all ${matchingCount}`}
                  </button>
                </li>
              ) : null}
            </ul>
          )}
        </section>
      )
    }
    const hasSubscriptions = groups.searches.length + groups.artists.length + groups.labels.length > 0
    const visibleGroups = [
      group('searches', 'Searches', groups.searches, 'No search subscriptions.'),
      group('artists', 'Artists', groups.artists, 'Use the bell on a followed artist in Settings › Following.'),
      group('labels', 'Labels', groups.labels, 'Use the bell on a followed label in Settings › Following.'),
    ]
    return (
      <>
        <p className="notifications-hint">
          What you get notified about. Following an artist or label in{' '}
          <Link to="/settings/following">Settings › Following</Link> fills Discover; its bell decides whether you also
          get notified. Email address is in <Link to="/settings/email">Settings › Email</Link>.
        </p>
        {this.props.emailVerified ? null : this.renderEmailRequired('Subscriptions')}
        <div className="notifications-add-search" aria-label="Add a search">
          <GlobalSearchBar
            key={this.state.newSearchKey}
            terms={this.state.newSearchTerms}
            onChange={(newSearchTerms: SearchTerm[], newSearchInput: string) => this.setState({ newSearchTerms, newSearchInput })}
            onSearch={(committedTerms: SearchTerm[], inputValue: string) => this.addSearch(this.newSearchText(committedTerms, inputValue))}
            onClearSearch={() => this.setState({ newSearchTerms: [], newSearchInput: '' })}
            // Picking an artist or label subscribes to it straight away, on its own
            entityTypes={['artist', 'label']}
            showEntitySearchStatus
            onEntitySelect={({ type, id }: { type: string; id: number }) => this.addSearch(`${type}:${id}`)}
            placeholder="Search text, or artist:Name / label:Name"
            styles="top_bar"
            className="notifications-add-search_bar"
            disabled={!this.props.emailVerified}
            loading={this.state.addingSearch}
          />
          <button
            type="button"
            className="button button-push_button button-push_button-small button-push_button-primary notifications-add-search_button"
            disabled={
              !this.props.emailVerified ||
              this.state.addingSearch ||
              !this.newSearchText() ||
              this.hasUnresolvedEntity()
            }
            onClick={() => this.addSearch()}
          >
            Add
          </button>
        </div>
        {/* The filter starts as a pill and turns into a field like the one above when clicked */}
        {hasSubscriptions ? (
          <div
            className="notifications-subscription-filter"
            ref={(el) => (this.subscriptionFilterContainer = el)}
            onKeyDown={(e) => e.key === 'Escape' && this.closeSubscriptionFilter()}
            // An empty field turns back into the pill once focus leaves it (not when it moves within, e.g. to clear)
            onBlur={(e) => {
              if (!this.state.subscriptionFilter.trim() && !e.currentTarget.contains(e.relatedTarget)) {
                this.closeSubscriptionFilter()
              }
            }}
          >
            {this.state.subscriptionFilterOpen ? (
              <SearchBar
                styles="top_bar"
                placeholder="Filter subscriptions"
                value={filter}
                onChange={({ target: { value } }) => this.setState({ subscriptionFilter: value })}
                onClearSearch={() => this.closeSubscriptionFilter()}
              />
            ) : (
              <button
                type="button"
                className="notifications-pill-toggle"
                onClick={() => this.setState({ subscriptionFilterOpen: true })}
              >
                <FontAwesomeIcon icon="magnifying-glass" /> Filter
              </button>
            )}
          </div>
        ) : null}
        <div className="notifications-subscription-groups">
          {visibleGroups}
          {filter && visibleGroups.every((g) => g === null) ? (
            <p className="notifications-empty">No subscriptions match “{filter}”.</p>
          ) : null}
        </div>
      </>
    )
  }

  render() {
    const { tab, unreadCount } = this.props
    return (
      <div className="page-container scroll-container notifications-page" style={this.props.style}>
        {/* The tabs sit in a bar like the cart controls above the cart track list */}
        <div className="top-bar input-layout notifications-top_bar">
          <div
            role="tablist"
            aria-label="Notifications"
            className="select-button select-button--container state-select-button--container noselect notifications-tabs"
          >
            {TABS.map(({ key, label }) => (
              <NavLink
                key={key}
                to={`/notifications/${key}`}
                role="tab"
                aria-selected={tab === key ? 'true' : 'false'}
                className={`select_button-button notifications-tab${
                  tab === key ? ' select_button-button__active notifications-tab--active' : ''
                }`}
              >
                {label}
                {key === 'activity' && unreadCount > 0 ? ` ${unreadCount}` : ''}
              </NavLink>
            ))}
          </div>
          {tab === 'activity' && this.state.events?.length ? this.renderMarkAllHeard() : null}
        </div>
        <div className="notifications-content">
          {tab === 'samples'
            ? this.renderSamples()
            : tab === 'subscriptions'
              ? this.renderSubscriptions()
              : this.renderActivity()}
        </div>
      </div>
    )
  }
}

export default NotificationsPage
