import React, { Component } from 'react'
import { requestJSONwithCredentials } from './request-json-with-credentials'
import { apiURL } from './config'
import './AdminDuplicates.css'
import { withRouter } from 'react-router-dom'
import AdminTabs from './AdminTabs'
import type { RouteComponentProps } from 'react-router-dom'

type DuplicateType = 'artist' | 'track' | 'release'

// A pair of suspected duplicates of GET /admin/duplicates/:type; the fields depend on the type.
interface DuplicatePair {
  id: number | string
  id1: number
  id2: number
}

interface ArtistDuplicate extends DuplicatePair {
  name1: string
  name2: string
}

interface TrackDuplicate extends DuplicatePair {
  title1: string
  title2: string
  version1?: string | null
  version2?: string | null
  artists1: { name: string; role: string }[]
  artists2: { name: string; role: string }[]
}

interface ReleaseDuplicate extends ArtistDuplicate {
  artists1?: string[] | null
  artists2?: string[] | null
}

type Duplicate = ArtistDuplicate | TrackDuplicate | ReleaseDuplicate

interface AdminDuplicatesState {
  loading: boolean
  processing: boolean
  duplicates: Duplicate[]
  type: DuplicateType
}

class AdminDuplicates extends Component<RouteComponentProps, AdminDuplicatesState> {
  constructor(props: RouteComponentProps) {
    super(props)
    this.state = {
      loading: true,
      processing: false,
      duplicates: [],
      type: 'artist',
    }
  }

  async fetchDuplicates(type: DuplicateType) {
    this.setState({ loading: true, type })
    try {
      const duplicates = await requestJSONwithCredentials<Duplicate[]>({ url: `${apiURL}/admin/duplicates/${type}` })
      this.setState({ duplicates, loading: false })
    } catch (e) {
      console.error(e)
      this.setState({ loading: false })
    }
  }

  async componentDidMount() {
    await this.fetchDuplicates('artist')
  }

  async merge(keptId: number, deletedId: number, keptName: string, deletedName: string) {
    if (!window.confirm(`Merge "${deletedName}" (${deletedId}) into "${keptName}" (${keptId})?`)) return
    this.setState({ processing: true })
    try {
      await requestJSONwithCredentials({
        url: `${apiURL}/admin/duplicates/${this.state.type}/merge`,
        method: 'POST',
        body: { keptId, deletedId },
      })
      await this.fetchDuplicates(this.state.type)
    } finally {
      this.setState({ processing: false })
    }
  }

  async ignore(id1: number, id2: number) {
    this.setState({ processing: true })
    try {
      await requestJSONwithCredentials({
        url: `${apiURL}/admin/duplicates/${this.state.type}/ignore`,
        method: 'POST',
        body: { id1, id2 },
      })
      await this.fetchDuplicates(this.state.type)
    } finally {
      this.setState({ processing: false })
    }
  }

  renderArtist(duplicate: ArtistDuplicate) {
    return (
      <div key={duplicate.id} className="duplicate-item">
        <div className="duplicate-details">
          <div>
            <strong>{duplicate.name1}</strong> ({duplicate.id1})
          </div>
          <div>
            <strong>{duplicate.name2}</strong> ({duplicate.id2})
          </div>
        </div>
        <div className="duplicate-actions">
          <button disabled={this.state.processing} onClick={() => this.merge(duplicate.id1, duplicate.id2, duplicate.name1, duplicate.name2)}>
            Keep Left
          </button>
          <button disabled={this.state.processing} onClick={() => this.merge(duplicate.id2, duplicate.id1, duplicate.name2, duplicate.name1)}>
            Keep Right
          </button>
          <button disabled={this.state.processing} onClick={() => this.ignore(duplicate.id1, duplicate.id2)}>
            Ignore
          </button>
        </div>
      </div>
    )
  }

  renderTrack(duplicate: TrackDuplicate) {
    const formatArtists = (artists: { name: string; role: string }[]) => artists.map((a) => `${a.name} (${a.role})`).join(', ')
    const title1 = `${duplicate.title1}${duplicate.version1 ? ` (${duplicate.version1})` : ''}`
    const title2 = `${duplicate.title2}${duplicate.version2 ? ` (${duplicate.version2})` : ''}`
    return (
      <div key={duplicate.id} className="duplicate-item">
        <div className="duplicate-details">
          <div>
            <strong>{title1}</strong>
            <br />
            <small>{formatArtists(duplicate.artists1)}</small> ({duplicate.id1})
          </div>
          <div>
            <strong>{title2}</strong>
            <br />
            <small>{formatArtists(duplicate.artists2)}</small> ({duplicate.id2})
          </div>
        </div>
        <div className="duplicate-actions">
          <button disabled={this.state.processing} onClick={() => this.merge(duplicate.id1, duplicate.id2, title1, title2)}>
            Keep Left
          </button>
          <button disabled={this.state.processing} onClick={() => this.merge(duplicate.id2, duplicate.id1, title2, title1)}>
            Keep Right
          </button>
          <button disabled={this.state.processing} onClick={() => this.ignore(duplicate.id1, duplicate.id2)}>
            Ignore
          </button>
        </div>
      </div>
    )
  }

  renderRelease(duplicate: ReleaseDuplicate) {
    const formatArtists = (artists?: string[] | null) => (artists ? artists.join(', ') : 'Unknown')
    return (
      <div key={duplicate.id} className="duplicate-item">
        <div className="duplicate-details">
          <div>
            <strong>{duplicate.name1}</strong>
            <br />
            <small>{formatArtists(duplicate.artists1)}</small> ({duplicate.id1})
          </div>
          <div>
            <strong>{duplicate.name2}</strong>
            <br />
            <small>{formatArtists(duplicate.artists2)}</small> ({duplicate.id2})
          </div>
        </div>
        <div className="duplicate-actions">
          <button disabled={this.state.processing} onClick={() => this.merge(duplicate.id1, duplicate.id2, duplicate.name1, duplicate.name2)}>
            Keep Left
          </button>
          <button disabled={this.state.processing} onClick={() => this.merge(duplicate.id2, duplicate.id1, duplicate.name2, duplicate.name1)}>
            Keep Right
          </button>
          <button disabled={this.state.processing} onClick={() => this.ignore(duplicate.id1, duplicate.id2)}>
            Ignore
          </button>
        </div>
      </div>
    )
  }

  render() {
    return (
      <div className="page-container scroll-container admin-duplicates">
        <AdminTabs />
        <div className="admin-duplicates-header">
          <h1>Suspected Duplicates</h1>
        </div>
        <div className="tabs">
          <button className={this.state.type === 'artist' ? 'active' : ''} onClick={() => this.fetchDuplicates('artist')}>
            Artists
          </button>
          <button className={this.state.type === 'track' ? 'active' : ''} onClick={() => this.fetchDuplicates('track')}>
            Tracks
          </button>
          <button
            className={this.state.type === 'release' ? 'active' : ''}
            onClick={() => this.fetchDuplicates('release')}
          >
            Releases
          </button>
        </div>
        {this.state.loading ? (
          <div>Loading...</div>
        ) : (
          <div className="duplicate-list">
            {this.state.duplicates.length === 0 && <div>No suspected duplicates found.</div>}
            {this.state.duplicates.map((d) => {
              if (this.state.type === 'artist') return this.renderArtist(d as ArtistDuplicate)
              if (this.state.type === 'track') return this.renderTrack(d as TrackDuplicate)
              if (this.state.type === 'release') return this.renderRelease(d as ReleaseDuplicate)
              return null
            })}
          </div>
        )}
      </div>
    )
  }
}

export default withRouter(AdminDuplicates)
