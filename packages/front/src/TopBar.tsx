import './TopBar.css'
import React, { Component } from 'react'
import MenuNavButton from './MenuNavButton'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import * as R from 'ramda'
import { Link, NavLink, withRouter, type RouteComponentProps } from 'react-router-dom'
import ExternalLink from './ExternalLink'
import Onboarding from './Onboarding'
import GlobalSearchBarComponent from './GlobalSearchBar'
import DropDownButton from './DropDownButton'
import { isMobile } from 'react-device-detect'
import Popup from './Popup'
import { searchTermsToQueryString, searchTermsToString, type SearchTerm } from './searchTerms'
import type { Cart, SearchNotification, StoreDetails, UserSettings } from 'fomoplayer_shared/types'
import type { SearchFiltersState } from './App'
import { requestJSONwithCredentials } from './request-json-with-credentials'

interface TopBarProps extends RouteComponentProps {
  unreadNotificationCount?: number
  modifyingNotification?: boolean
  emailVerified?: boolean
  triggerSearch?: unknown
  searchInProgress?: boolean
  searchActive: boolean
  onSearch: (terms: SearchTerm[], filters?: SearchFiltersState) => unknown
  onLogoutClicked: React.MouseEventHandler<HTMLButtonElement>
  handleToggleNotificationClick: (
    searchTerms: SearchTerm[],
    subscribe: boolean,
    storeNames?: string[],
  ) => Promise<void> | void
  listState: string
  notifications: SearchNotification[]
  searchTerms?: SearchTerm[]
  searchBarResetCount?: number
  searchFilters: SearchFiltersState
  userSettings: Partial<UserSettings>
  isAdmin?: boolean
  stores?: StoreDetails[]
  carts: Pick<Cart, 'uuid' | 'name' | 'isDefault'>[]
  onSelectCart: (uuid: string) => void
  onKeyboardShortcutsClicked: () => void
  onOnboardingButtonClicked: () => void
  onHelpButtonClicked?: React.MouseEventHandler<SVGSVGElement>
}

interface TopBarState {
  committedTerms: SearchTerm[]
  inputValue: string
  supportMenuOpen: boolean
  emailVerificationDismissed: boolean
  discoverMenuOpen: boolean
  cartsMenuOpen: boolean
  genres: string[]
  modifyingNotification?: boolean
}

// TODO(types): GlobalSearchBar is still JavaScript, so its props are inferred as all required; remove the cast when it is
// typed.
const GlobalSearchBar = GlobalSearchBarComponent as unknown as React.ComponentType<Record<string, unknown>>

class TopBar extends Component<TopBarProps, TopBarState> {
  constructor(props: TopBarProps) {
    super(props)

    this.state = {
      committedTerms: props.searchTerms || [],
      inputValue: '',
      supportMenuOpen: false,
      emailVerificationDismissed: localStorage.getItem('emailVerificationDismissed') === 'true',
      discoverMenuOpen: false,
      cartsMenuOpen: false,
      genres: [],
    }
  }

  dismissEmailVerification() {
    localStorage.setItem('emailVerificationDismissed', 'true')
    this.setState({ emailVerificationDismissed: true })
  }

  // The search typing starts after a pause. Its timer is not React state: Enter right after a change must cancel the
  // timer that change started, before React has applied it, or the search runs twice (two history entries).
  searchDebounce: ReturnType<typeof setTimeout> | undefined

  cancelPendingSearch() {
    clearTimeout(this.searchDebounce)
    this.searchDebounce = undefined
  }

  componentWillUnmount() {
    this.cancelPendingSearch()
  }

  // Called by SearchBar on every change (typing, commit, remove).
  // committedTerms — pills that have been fully committed
  // inputValue     — text currently being typed (not yet a pill)
  handleChange(committedTerms: SearchTerm[], inputValue: string) {
    this.setState({ committedTerms, inputValue })
    this.cancelPendingSearch()

    const partialTerms = inputValue.trim() ? [{ type: 'text', value: inputValue.trim() }] : []
    const effectiveTerms = [...committedTerms, ...partialTerms]

    if (effectiveTerms.length === 0) {
      this.props.onSearch([], this.props.searchFilters)
      return
    }

    // The bar already shows the search on screen (a name filled in, a word typed and deleted again): nothing to search
    const shownQuery = searchTermsToQueryString(this.props.searchTerms || [])
    if (this.props.searchActive && searchTermsToQueryString(effectiveTerms) === shownQuery) return

    this.searchDebounce = setTimeout(async () => {
      this.searchDebounce = undefined
      await this.props.onSearch(effectiveTerms, { onlyNew: false } as unknown as SearchFiltersState) // TODO(types): onlyNew is a string in SearchFilters, this passes false
    }, 1000)
  }

  // Called by SearchBar on Enter — triggers an immediate search.
  handleSearch(committedTerms: SearchTerm[], inputValue: string) {
    this.cancelPendingSearch()
    const partialTerms = inputValue.trim() ? [{ type: 'text', value: inputValue.trim() }] : []
    const effectiveTerms = [...committedTerms, ...partialTerms]
    return this.props.onSearch(effectiveTerms, { onlyNew: false } as unknown as SearchFiltersState) // TODO(types): onlyNew is a string in SearchFilters, this passes false
  }

  getNotificationSubscriptions() {
    const searchString = searchTermsToString(this.props.searchTerms || [])
    return this.props.notifications.filter(R.propEq(searchString?.toLocaleLowerCase(), 'text'))
  }

  componentDidMount() {
    requestJSONwithCredentials({ path: '/genres' })
      .then((genres) => this.setState({ genres }))
      .catch((e) => console.error('Failed to fetch genres', e))
  }

  componentDidUpdate(prevProps: TopBarProps) {
    // A reset (e.g. "Find similar" on a cart) replaces everything in the search bar, typed text included.
    if (prevProps.searchBarResetCount !== this.props.searchBarResetCount) {
      this.cancelPendingSearch()
      this.setState({ committedTerms: this.props.searchTerms || [], inputValue: '' })
      return
    }
    if (prevProps.searchTerms !== this.props.searchTerms) {
      // Only sync entity terms from props. Text terms must never flow back into
      // committedTerms from App state — that would promote in-progress typed text
      // into pills every time the debounced search fires.
      const incomingEntityTerms = (this.props.searchTerms || []).filter((t) => t.type !== 'text')
      const currentEntityTerms = this.state.committedTerms.filter((t) => t.type !== 'text')

      if (JSON.stringify(incomingEntityTerms) !== JSON.stringify(currentEntityTerms)) {
        const committedTextTerms = this.state.committedTerms.filter((t) => t.type === 'text')
        this.setState({ committedTerms: [...incomingEntityTerms, ...committedTextTerms] })
      }
    }
  }

  render() {
    const notificationSubscriptions = this.getNotificationSubscriptions()
    const subscribed = notificationSubscriptions.length > 0
    const searchString = searchTermsToString(this.props.searchTerms || [])
    const notificationSubscriptionDisabled =
      searchString === '' || this.state.modifyingNotification || !this.props.emailVerified
    const notificationSubscriptionLoading = this.state.modifyingNotification

    return (
      <div className="top_bar">
        <div className="top_bar_contents">
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }} className="menu_left">
            <Popup
              anchor={
                <MenuNavButton
                  label="Discover"
                  icon={<FontAwesomeIcon icon="play" />}
                  to={isMobile ? '' : '/tracks/new'}
                  selected={['recent', 'new', 'heard'].includes(this.props.listState)}
                />
              }
              open={this.state.discoverMenuOpen}
              onOpenChanged={(open) => this.setState({ discoverMenuOpen: open })}
              popupClassName={'popup_content-right'}
            >
              <div style={{ flexDirection: 'column', display: 'flex', minWidth: 250 }}>
                <NavLink
                  style={(isActive) => ({ opacity: isActive ? 1 : 0.7 })}
                  to={'/tracks/new'}
                  className={'pill pill-button button-push_button-small'}
                  onClick={() => this.setState({ discoverMenuOpen: false })}
                >
                  <span className={'pill-button-contents button-push_button_label'}>New tracks</span>
                </NavLink>
                <NavLink
                  style={(isActive) => ({ opacity: isActive ? 1 : 0.7 })}
                  to={'/tracks/recent'}
                  className={'pill pill-button button-push_button-small'}
                  onClick={() => this.setState({ discoverMenuOpen: false })}
                >
                  <span className={'pill-button-contents button-push_button_label'}>Recently added</span>
                </NavLink>
                <NavLink
                  style={(isActive) => ({ opacity: isActive ? 1 : 0.7 })}
                  to={'/tracks/heard'}
                  className={'pill pill-button button-push_button-small'}
                  onClick={() => this.setState({ discoverMenuOpen: false })}
                >
                  <span className={'pill-button-contents button-push_button_label'}>Recently played</span>
                </NavLink>
              </div>
            </Popup>
            <Popup
              anchor={
                <MenuNavButton
                  label="Carts"
                  icon={<FontAwesomeIcon icon="cart-shopping" />}
                  selected={this.props.listState === 'carts'}
                  to={isMobile ? '' : `/carts/${this.props.carts.find(R.prop('isDefault'))!.uuid}`}
                />
              }
              open={this.state.cartsMenuOpen}
              onOpenChanged={(open) => this.setState({ cartsMenuOpen: open })}
              popupClassName={'popup_content-right'}
            >
              <div style={{ flexDirection: 'column', display: 'flex', minWidth: 250, overflowY: 'auto' }}>
                {this.props.carts.map(({ name, uuid }) => (
                  <NavLink
                    style={(isActive) => ({ opacity: isActive ? 1 : 0.7 })}
                    to={`/carts/${uuid}`}
                    className={'pill pill-button button-push_button-small'}
                    onClick={() => {
                      this.setState({ cartsMenuOpen: false })
                      this.props.onSelectCart(uuid)
                    }}
                    key={uuid}
                  >
                    <span className={'pill-button-contents'}>{name}</span>
                  </NavLink>
                ))}
              </div>
            </Popup>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }} className={`menu_search`}>
            <GlobalSearchBar
              key={this.props.searchBarResetCount || 0}
              terms={this.state.committedTerms}
              onChange={this.handleChange.bind(this)}
              onSearch={this.handleSearch.bind(this)}
              onClearSearch={() => this.handleChange([], '')}
              styles="top_bar"
              className={this.props.searchActive ? '' : 'search__inactive'}
              genres={this.state.genres || []}
            />
            {this.props.searchActive && (
              <>
                <span
                  className={`subscribe_button popup_container ${
                    !this.props.userSettings.emailVerified ? 'email_not_verified' : ''
                  }`}
                  style={{ whiteSpace: 'nowrap' }}
                >
                  <DropDownButton
                    size={'top_bar'}
                    onClick={async (e: React.MouseEvent) => {
                      e.stopPropagation()
                      this.setState({ modifyingNotification: true })
                      await this.props.handleToggleNotificationClick(this.props.searchTerms || [], !subscribed)
                      this.setState({ modifyingNotification: false })
                    }}
                    disabled={notificationSubscriptionDisabled}
                    loading={notificationSubscriptionLoading}
                    icon={subscribed ? 'bell-slash' : 'bell'}
                    label={subscribed ? 'Unsubscribe' : 'Subscribe'}
                    popupClassName={'popup_content-left'}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {this.props.stores?.map(({ storeName, purchaseAvailable }) => {
                        const isSubscribed = notificationSubscriptions.some(R.propEq(storeName, 'storeName'))
                        return (
                          <button
                            disabled={notificationSubscriptionDisabled}
                            style={{ display: 'flex', alignItems: 'center', gap: 4 }}
                            className="button button-push_button button-push_button-small button-push_button-primary"
                            onClick={async (e) => {
                              e.stopPropagation()
                              try {
                                this.setState({ modifyingNotification: true })
                                await this.props.handleToggleNotificationClick(
                                  this.props.searchTerms || [],
                                  !isSubscribed,
                                  [storeName],
                                )
                              } finally {
                                this.setState({ modifyingNotification: false })
                              }
                            }}
                            key={`store-${storeName}`}
                          >
                            <FontAwesomeIcon icon={isSubscribed ? 'bell-slash' : 'bell'} />
                            <span style={{ flex: 1, textAlign: 'left' }}>{storeName}</span>
                            {purchaseAvailable && <FontAwesomeIcon icon="money-bills" />}
                          </button>
                        )
                      })}
                    </div>
                  </DropDownButton>
                </span>
                {!this.props.userSettings.emailVerified && !this.state.emailVerificationDismissed && (
                  <div
                    style={{
                      padding: '0 8px 0 4px',
                      height: '100%',
                      flex: 0,
                    }}
                    className="email_not_verified_container popup_container"
                  >
                    <span
                      className={'popup-anchor'}
                      style={{ height: '100%', display: 'flex', gap: 8, alignItems: 'center' }}
                    >
                      <FontAwesomeIcon icon={'circle-exclamation'} />{' '}
                      <span className="button-top_bar_button_label" style={{ fontSize: '75%' }}>
                        Subscription unavailable
                      </span>
                    </span>
                    <div
                      className={'popup_content popup_content-notification popup_content-left'}
                      style={{ minWidth: 250, flexDirection: 'column' }}
                    >
                      <span style={{ padding: '1rem' }}>
                        E-mail is not set or verified.{' '}
                        <Link to={'/settings/following'}>
                          <strong>Please update details in the settings</strong>.
                        </Link>
                      </span>
                      <button
                        className={'button button-push_button button-push_button-primary button-push_button-small'}
                        onClick={this.dismissEmailVerification.bind(this)}
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
          <div style={{ alignItems: 'center' }} className="menu_right">
            <Popup
              open={this.state.supportMenuOpen}
              onOpenChanged={(open) => this.setState({ supportMenuOpen: open })}
              anchor={
                <div
                  style={{ padding: '0 8px', display: 'flex', alignItems: 'center' }}
                  className={'support_menu_label'}
                  data-onboarding-id="support-button"
                  onMouseEnter={() => {
                    if (Onboarding.active && Onboarding.isCurrentStep(Onboarding.steps.Support)) {
                      this.setState({ supportMenuOpen: true })
                      setTimeout(() => Onboarding.helpers!.next(), 500)
                    }
                  }}
                >
                  <span className="button-top_bar_button_icon">
                    <FontAwesomeIcon icon="life-ring" />
                  </span>
                  <span className="button-top_bar_button_label">Support </span>
                  <FontAwesomeIcon icon="caret-down" className="support_menu_label_arrow" />
                </div>
              }
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <button
                  className="button button-push_button button-push_button-large button-push_button-primary"
                  onClick={() => {
                    this.props.history.push('/new')
                    this.setState({ supportMenuOpen: false })
                    this.props.onOnboardingButtonClicked()
                  }}
                >
                  <FontAwesomeIcon icon="circle-question" onClick={this.props.onHelpButtonClicked} /> Show Tutorial
                </button>
                {!isMobile && (
                  <button
                    onClick={() => {
                      this.setState({ supportMenuOpen: false })
                      this.props.onKeyboardShortcutsClicked()
                    }}
                    className="button button-push_button button-push_button-large button-push_button-primary"
                  >
                    <FontAwesomeIcon icon="keyboard" className="popup-anchor" data-help-id="keyboard-shortcuts" />{' '}
                    Keyboard Shortcuts
                  </button>
                )}
                <ExternalLink
                  href={'https://github.com/gadgetmies/fomoplayer/wiki/Getting-started'}
                  className={`pill pill-link pill-link-large`}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-onboarding-id="instructions-button"
                >
                  <FontAwesomeIcon icon={['fab', 'github']} />
                  &nbsp; Instructions
                </ExternalLink>
                <ExternalLink
                  href={'https://github.com/gadgetmies/fomoplayer#browser-extension'}
                  className={`pill pill-link pill-link-large`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <FontAwesomeIcon icon={['fas', 'puzzle-piece']} />
                  &nbsp; Browser Extension
                </ExternalLink>
                <ExternalLink
                  href={'https://github.com/gadgetmies/fomoplayer/issues'}
                  className={`pill pill-link pill-link-large`}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-onboarding-id="issues-button"
                >
                  <FontAwesomeIcon icon="exclamation-circle" />
                  &nbsp; Report an issue
                </ExternalLink>
                <ExternalLink
                  href={'https://github.com/gadgetmies/fomoplayer/discussions/new?category=ideas'}
                  className={`pill pill-link pill-link-large`}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-onboarding-id="improvements-button"
                >
                  <FontAwesomeIcon icon="lightbulb" />
                  &nbsp; Share improvement ideas
                </ExternalLink>
              </div>
            </Popup>
            {this.props.isAdmin && (
              <MenuNavButton
                to={'/admin'}
                label={''}
                title={'Admin'}
                aria-label={'Admin'}
                icon={<FontAwesomeIcon icon="user-shield" />}
                className={'admin_button'}
                selected={this.props.listState === 'admin'}
              />
            )}
            <MenuNavButton
              to={'/notifications/activity'}
              label="Notifications"
              aria-label={`Notifications${
                this.props.unreadNotificationCount! > 0 ? `, ${this.props.unreadNotificationCount} unread` : ''
              }`}
              icon={
                <span className="notifications_button_icon">
                  <FontAwesomeIcon icon="bell" />
                  {this.props.unreadNotificationCount! > 0 ? (
                    <span className="notifications-badge" data-testid="notifications-unread-count">
                      {this.props.unreadNotificationCount}
                    </span>
                  ) : null}
                </span>
              }
              className={'notifications_button'}
              selected={this.props.location?.pathname?.startsWith('/notifications')}
            />
            <MenuNavButton
              to={'/settings/following'}
              onClick={() => {
                if (Onboarding.active && Onboarding.isCurrentStep(Onboarding.steps.Settings)) {
                  setTimeout(() => Onboarding.helpers!.next(), 500)
                }
              }}
              data-onboarding-id="settings-button"
              label={'Settings'}
              icon={<FontAwesomeIcon icon="cog" />}
              className={'settings_button'}
              selected={this.props.listState === 'settings'}
            />
            <div style={{ display: 'flex', alignItems: 'center' }} className="logout_container">
              <button
                className={`button button-push_button button-push_button-top_bar button-push_button-primary`}
                style={{ display: 'flex', gap: 8 }}
                onClick={this.props.onLogoutClicked}
              >
                <span className={'button-top_bar_button_label'}>Logout</span>
                <span className={'button-top_bar_button_icon'}>
                  <FontAwesomeIcon icon={'right-from-bracket'} />
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }
}

export default withRouter(TopBar)
