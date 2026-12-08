import React, { useCallback, useEffect, useState } from 'react'
import { requestJSONwithCredentials } from './request-json-with-credentials'
import { apiURL } from './config'
import './AdminMislabeled.css'
import AdminTabs from './AdminTabs'

type EntityType = 'artist' | 'label'

// A target to reassign tracks to: an existing artist or label (`targetId`) or a new artist (`targetName` only).
interface ReassignTarget {
  targetType: EntityType
  targetId?: number
  targetName: string
}

// One element of GET /admin/mislabeled/:type.
interface MislabeledEntity {
  id: number
  name: string
  url?: string | null
  reason: string
  trackCount: number
  releaseCount?: number
  similarity?: number | null
}

interface MislabeledTrack {
  id: number
  title: string
  version?: string | null
  role?: string | null
  trackUrl?: string | null
  releaseId?: number | null
  releaseName?: string | null
  releaseUrl?: string | null
  artists?: { name: string; role: string }[] | null
}

interface ReleaseGroup {
  releaseId: number | null
  releaseName?: string | null
  releaseUrl?: string | null
  tracks: MislabeledTrack[]
}

// One element of GET /admin/bandcamp/artist-name-mismatches.
interface ArtistNameMismatch {
  storeArtistId: string | number
  artistId: number
  url?: string | null
  currentName: string
  subdomain: string
  similarity: number
}

const REASON_LABELS: Record<string, string> = {
  url_collides_with_label: 'URL is also a label URL',
  url_collides_with_artist: 'URL is also an artist URL',
  name_subdomain_mismatch: 'Name differs from subdomain',
  page_is_label: 'Page is actually a label',
  page_is_artist: 'Page is actually an artist',
  manual: 'Flagged manually',
}

const formatArtists = (artists: MislabeledTrack['artists']) => (artists && artists.length ? artists.map((a) => `${a.name} (${a.role})`).join(', ') : '—')

// Group a flat track list (from the inspect endpoint) by release, preserving
// order, so the detail view can offer a per-release bulk reassignment. Tracks
// with no release fall into a trailing group keyed by `null`.
const groupTracksByRelease = (tracks: MislabeledTrack[]) => {
  const groups: ReleaseGroup[] = []
  const byReleaseId = new Map<number | null, ReleaseGroup>()
  tracks.forEach((track) => {
    const key = track.releaseId == null ? null : track.releaseId
    let group = byReleaseId.get(key)
    if (!group) {
      group = { releaseId: track.releaseId ?? null, releaseName: track.releaseName, releaseUrl: track.releaseUrl, tracks: [] }
      byReleaseId.set(key, group)
      groups.push(group)
    }
    group.tracks.push(track)
  })
  return groups
}

// Render text as a link to its Bandcamp page when a URL is known, otherwise the
// bare text — used wherever the view names an artist, label, release or track.
const BandcampLink = ({ url, children }: { url?: string | null; children?: React.ReactNode }) =>
  url ? (
    <a href={url} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ) : (
    <>{children}</>
  )

// Search + pick an entity. With `fixedType` the type selector is hidden and the
// search is locked to that type (used for manual flagging); otherwise the user
// chooses artist/label (used to pick a track's reassignment target).
interface EntityPickerProps {
  onPick: (target: ReassignTarget) => void
  processing: boolean
  fixedType?: EntityType
}

function EntityPicker({ onPick, processing, fixedType }: EntityPickerProps) {
  const [pickedType, setPickedType] = useState<EntityType>('artist')
  const targetType = fixedType || pickedType
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<{ id: number; name: string }[]>([])
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const q = query.trim()
    if (!q) {
      setResults([])
      return undefined
    }
    let active = true
    const timer = setTimeout(async () => {
      try {
        const rows = await requestJSONwithCredentials<{ id: number; name: string }[]>({
          url: `${apiURL}/entities/search?type=${targetType}&q=${encodeURIComponent(q)}`,
        })
        if (active) {
          setResults(rows)
          setOpen(true)
        }
      } catch (e) {
        console.error(e)
      }
    }, 200)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [query, targetType])

  // Only artists can be created on the fly here; the label reassign path
  // requires an existing label id.
  const trimmed = query.trim()
  const canCreate = targetType === 'artist' && trimmed !== ''
  const exactMatch = results.some((r) => r.name.toLowerCase() === trimmed.toLowerCase())

  return (
    <div className="mislabeled-picker">
      {!fixedType && (
        <select value={pickedType} onChange={(e) => setPickedType(e.target.value as EntityType)} disabled={processing}>
          <option value="artist">Artist</option>
          <option value="label">Label</option>
        </select>
      )}
      <div className="mislabeled-search">
        <input
          type="text"
          placeholder={`Search ${targetType}…`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => (results.length > 0 || canCreate) && setOpen(true)}
          disabled={processing}
        />
        {open && (results.length > 0 || canCreate) && (
          <ul className="mislabeled-results">
            {results.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  disabled={processing}
                  onClick={() => {
                    setOpen(false)
                    setQuery('')
                    onPick({ targetType, targetId: r.id, targetName: r.name })
                  }}
                >
                  {r.name} <span className="muted">({r.id})</span>
                </button>
              </li>
            ))}
            {canCreate && !exactMatch && (
              <li>
                <button
                  type="button"
                  className="mislabeled-create-option"
                  disabled={processing}
                  onClick={() => {
                    setOpen(false)
                    setQuery('')
                    onPick({ targetType, targetName: trimmed })
                  }}
                >
                  ＋ Create new artist “{trimmed}”
                </button>
              </li>
            )}
          </ul>
        )}
      </div>
    </div>
  )
}

// Pick one or more reassignment targets for a single track, then apply them all
// at once. Each picked target shows as a removable chip; choosing several
// artists re-credits the track to a collaboration rather than moving it to a
// single artist. Applying clears the pending list via the `onApplied` callback.
interface TrackReassignProps {
  onReassign: (targets: ReassignTarget[], onApplied?: () => void) => void
  processing: boolean
}

function TrackReassign({ onReassign, processing }: TrackReassignProps) {
  const [targets, setTargets] = useState<ReassignTarget[]>([])

  const addTarget = (target: ReassignTarget) =>
    setTargets((prev) =>
      prev.some(
        (t) => t.targetType === target.targetType && t.targetId === target.targetId && t.targetName === target.targetName,
      )
        ? prev
        : [...prev, target],
    )

  return (
    <div className="mislabeled-reassign">
      {targets.length > 0 && (
        <ul className="mislabeled-targets">
          {targets.map((t, i) => (
            <li key={`${t.targetType}:${t.targetId ?? 'new'}:${t.targetName}`}>
              <span>
                {t.targetName} <span className="muted">{t.targetId ? `(${t.targetId})` : '(new)'} · {t.targetType}</span>
              </span>
              <button
                type="button"
                className="mislabeled-target-remove"
                disabled={processing}
                aria-label={`Remove ${t.targetName}`}
                onClick={() => setTargets((prev) => prev.filter((_, idx) => idx !== i))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <EntityPicker processing={processing} onPick={addTarget} />
      {targets.length > 0 && (
        <button
          type="button"
          className="mislabeled-reassign-apply"
          disabled={processing}
          onClick={() => onReassign(targets, () => setTargets([]))}
        >
          Reassign to {targets.length} {targets.length === 1 ? 'target' : 'targets'}
        </button>
      )}
    </div>
  )
}

function AdminMislabeled() {
  const [type, setType] = useState<EntityType>('artist')
  const [entities, setEntities] = useState<MislabeledEntity[]>([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<MislabeledEntity | null>(null)
  const [tracks, setTracks] = useState<MislabeledTrack[]>([])
  const [tracksLoading, setTracksLoading] = useState(false)
  const [processing, setProcessing] = useState(false)
  const [convertedLabel, setConvertedLabel] = useState<{ id: number; name: string } | null>(null)
  const [mismatches, setMismatches] = useState<ArtistNameMismatch[]>([])
  const [fixUrl, setFixUrl] = useState('')

  const fetchMismatches = useCallback(async () => {
    try {
      const rows = await requestJSONwithCredentials<ArtistNameMismatch[]>({ url: `${apiURL}/admin/bandcamp/artist-name-mismatches` })
      setMismatches(rows)
    } catch (e) {
      console.error(e)
    }
  }, [])

  const fetchEntities = useCallback(async (entityType: EntityType) => {
    setLoading(true)
    setSelected(null)
    setTracks([])
    try {
      const rows = await requestJSONwithCredentials<MislabeledEntity[]>({ url: `${apiURL}/admin/mislabeled/${entityType}` })
      setEntities(rows)
    } catch (e) {
      console.error(e)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchEntities(type)
  }, [type, fetchEntities])

  useEffect(() => {
    fetchMismatches()
  }, [fetchMismatches])

  const inspect = async (entity: MislabeledEntity) => {
    setSelected(entity)
    setTracksLoading(true)
    setTracks([])
    try {
      const rows = await requestJSONwithCredentials<MislabeledTrack[]>({
        url: `${apiURL}/admin/mislabeled/${type}/${entity.id}/tracks`,
      })
      setTracks(rows)
    } catch (e) {
      console.error(e)
    } finally {
      setTracksLoading(false)
    }
  }

  const reassign = async (track: MislabeledTrack, targets: ReassignTarget[], onApplied?: () => void) => {
    const targetList = targets
      .map(({ targetType, targetId, targetName }) => `${targetType} "${targetName}" ${targetId ? `(${targetId})` : '(new)'}`)
      .join(', ')
    if (!window.confirm(`Reassign "${track.title}" from ${type} "${selected!.name}" to ${targetList}?`)) return
    setProcessing(true)
    try {
      await requestJSONwithCredentials({
        url: `${apiURL}/admin/mislabeled/reassign`,
        method: 'POST',
        body: { sourceType: type, sourceId: selected!.id, targets, trackId: track.id, role: track.role },
      })
      setTracks((prev) => prev.filter((t) => t.id !== track.id))
      if (onApplied) onApplied()
    } catch (e) {
      console.error(e)
      window.alert('Reassign failed')
    } finally {
      setProcessing(false)
    }
  }

  const reassignRelease = async (group: ReleaseGroup, { targetType, targetId, targetName }: ReassignTarget) => {
    if (
      !window.confirm(
        `Reassign all ${group.tracks.length} track${group.tracks.length === 1 ? '' : 's'} of "${
          group.releaseName || group.releaseUrl || 'this release'
        }" from ${type} "${selected!.name}" to ${targetType} "${targetName}" ${targetId ? `(${targetId})` : '(new)'}?`,
      )
    )
      return
    setProcessing(true)
    try {
      await requestJSONwithCredentials({
        url: `${apiURL}/admin/mislabeled/reassign-release`,
        method: 'POST',
        body: { sourceType: type, sourceId: selected!.id, targetType, targetId, targetName, releaseId: group.releaseId },
      })
      const reassignedIds = new Set(group.tracks.map((t) => t.id))
      setTracks((prev) => prev.filter((t) => !reassignedIds.has(t.id)))
    } catch (e) {
      console.error(e)
      window.alert('Reassign failed')
    } finally {
      setProcessing(false)
    }
  }

  const ignore = async (entity: MislabeledEntity) => {
    if (!window.confirm(`Ignore "${entity.name}" (${entity.id})? It will be hidden until it is detected again.`)) return
    setProcessing(true)
    try {
      await requestJSONwithCredentials({
        url: `${apiURL}/admin/mislabeled/${type}/${entity.id}/ignore`,
        method: 'POST',
      })
      setEntities((prev) => prev.filter((e) => e.id !== entity.id))
    } catch (e) {
      console.error(e)
      window.alert('Ignore failed')
    } finally {
      setProcessing(false)
    }
  }

  const flagEntity = async ({ targetId, targetName }: ReassignTarget) => {
    setProcessing(true)
    try {
      await requestJSONwithCredentials({
        url: `${apiURL}/admin/mislabeled/${type}/${targetId}/flag`,
        method: 'POST',
      })
      await fetchEntities(type)
    } catch (e) {
      console.error(e)
      window.alert(`Could not flag "${targetName}"`)
    } finally {
      setProcessing(false)
    }
  }

  const convertToLabel = async () => {
    if (
      !window.confirm(
        `Convert artist "${selected!.name}" (${selected!.id}) into a label? Every track credited to it will be re-credited to the label, this artist's credit removed, its followers moved to follow the label, and the artist retired.`,
      )
    )
      return
    setProcessing(true)
    try {
      const res = await requestJSONwithCredentials<{ deleted?: boolean; labelId: number }>({
        url: `${apiURL}/admin/mislabeled/artist/${selected!.id}/convert-to-label`,
        method: 'POST',
      })
      window.alert(
        res.deleted
          ? 'Converted to label; followers moved and the artist retired.'
          : 'Converted to label, but the artist was kept: its followers could not be moved (the label has no Bandcamp store page).',
      )
      setConvertedLabel({ id: res.labelId, name: selected!.name })
      await fetchEntities(type)
    } catch (e) {
      console.error(e)
      window.alert('Convert failed')
    } finally {
      setProcessing(false)
    }
  }

  const refetchArtists = async () => {
    setProcessing(true)
    try {
      await requestJSONwithCredentials({
        url: `${apiURL}/admin/labels/${convertedLabel!.id}/refetch-bandcamp-artists`,
        method: 'POST',
      })
      window.alert(
        'Queued a background re-fetch of the label’s Bandcamp releases. Track artists will be corrected over the next few minutes.',
      )
      setConvertedLabel(null)
    } catch (e) {
      console.error(e)
      window.alert('Could not queue the artist re-fetch')
    } finally {
      setProcessing(false)
    }
  }

  const fixArtistMismatches = async ({ targetId, targetName }: ReassignTarget) => {
    setProcessing(true)
    try {
      const res = await requestJSONwithCredentials<{ fixed: number; checked: number }>({
        url: `${apiURL}/admin/artists/${targetId}/fix-bandcamp-mismatches`,
        method: 'POST',
      })
      window.alert(
        res.fixed > 0
          ? `Fixed ${res.fixed} mismatched Bandcamp page(s) held by “${targetName}”. Affected tracks will be re-credited over the next few minutes.`
          : `No mismatched Bandcamp pages found for “${targetName}” (checked ${res.checked}).`,
      )
      await fetchMismatches()
    } catch (e) {
      console.error(e)
      window.alert('Could not fix the artist’s Bandcamp pages')
    } finally {
      setProcessing(false)
    }
  }

  const fixMismatch = async (storeArtistId: ArtistNameMismatch['storeArtistId']) => {
    setProcessing(true)
    try {
      const res = await requestJSONwithCredentials<{ fixed?: boolean; name?: string; reason?: string }>({
        url: `${apiURL}/admin/bandcamp/artist-name-mismatches/${storeArtistId}/fix`,
        method: 'POST',
      })
      window.alert(
        res.fixed
          ? `Converted “${res.name}” into a label and queued a re-fetch to re-attribute its tracks to their real artists.`
          : `No change: ${res.reason || 'nothing to fix'}.`,
      )
      await fetchMismatches()
    } catch (e) {
      console.error(e)
      window.alert('Could not fix the mismatch')
    } finally {
      setProcessing(false)
    }
  }

  const ignoreMismatch = async (storeArtistId: ArtistNameMismatch['storeArtistId']) => {
    setProcessing(true)
    try {
      await requestJSONwithCredentials({
        url: `${apiURL}/admin/bandcamp/artist-name-mismatches/${storeArtistId}/ignore`,
        method: 'POST',
      })
      await fetchMismatches()
    } catch (e) {
      console.error(e)
      window.alert('Could not ignore the mismatch')
    } finally {
      setProcessing(false)
    }
  }

  const fixByUrl = async () => {
    const url = fixUrl.trim()
    if (!url) return
    setProcessing(true)
    try {
      const res = await requestJSONwithCredentials<{ fixed?: boolean; name?: string; reason?: string }>({
        url: `${apiURL}/admin/bandcamp/fix-artist-page`,
        method: 'POST',
        body: { url },
      })
      window.alert(
        res.fixed
          ? `Converted ${url} (“${res.name}”) into a label and queued a re-fetch to re-attribute its tracks to their real artists.`
          : `No change: ${res.reason || 'nothing to fix'}.`,
      )
      setFixUrl('')
      await fetchMismatches()
    } catch (e) {
      console.error(e)
      window.alert('Could not fix that Bandcamp page')
    } finally {
      setProcessing(false)
    }
  }

  const cleanup = async () => {
    if (
      !window.confirm(
        `Clean up "${selected!.name}" (${selected!.id})? Clears its bogus Bandcamp URL and deletes the ${type} if it has no tracks or followers left.`,
      )
    )
      return
    setProcessing(true)
    try {
      const res = await requestJSONwithCredentials<{ deleted?: boolean }>({
        url: `${apiURL}/admin/mislabeled/${type}/${selected!.id}/cleanup`,
        method: 'POST',
      })
      window.alert(res.deleted ? 'Source deleted.' : 'URL cleared; source kept (it still has tracks or followers).')
      await fetchEntities(type)
    } catch (e) {
      console.error(e)
      window.alert('Cleanup failed')
    } finally {
      setProcessing(false)
    }
  }

  const removeUrl = async () => {
    if (
      !window.confirm(
        `Remove the Bandcamp URL from artist "${selected!.name}" (${selected!.id})? The artist and all its tracks are kept; only its link to the Bandcamp page is cleared so a future import won't re-absorb tracks onto it.`,
      )
    )
      return
    setProcessing(true)
    try {
      await requestJSONwithCredentials({
        url: `${apiURL}/admin/mislabeled/artist/${selected!.id}/remove-url`,
        method: 'POST',
      })
      window.alert('Bandcamp URL removed from the artist.')
      await fetchEntities(type)
    } catch (e) {
      console.error(e)
      window.alert('Could not remove the URL')
    } finally {
      setProcessing(false)
    }
  }

  const renderList = () => (
    <div className="mislabeled-list">
      {convertedLabel && (
        <div className="mislabeled-converted">
          <span>
            Converted “{convertedLabel.name}” to label #{convertedLabel.id}. Re-fetch its Bandcamp releases to
            re-attribute tracks to their real artists?
          </span>
          <button type="button" disabled={processing} onClick={refetchArtists}>
            Re-fetch artists
          </button>
          <button type="button" disabled={processing} onClick={() => setConvertedLabel(null)}>
            Dismiss
          </button>
        </div>
      )}
      <div className="mislabeled-flag">
        <div className="mislabeled-flag-text">
          <span>Flag a {type} as mislabeled:</span>
          <p className="mislabeled-help">
            Adds the chosen {type} to the review list below. This only flags it — its tracks and pages are left
            untouched until you Inspect it and reassign its tracks{' '}
            {type === 'artist' ? '(or Convert it to a label if it is really a label)' : ''}.
          </p>
        </div>
        <EntityPicker fixedType={type} processing={processing} onPick={flagEntity} />
      </div>
      <div className="mislabeled-flag">
        <div className="mislabeled-flag-text">
          <span>Fix an artist that is really a label:</span>
          <p className="mislabeled-help">
            Use this when a Bandcamp page was imported as an artist but is actually a label whose releases are by
            various artists. Converts every matching Bandcamp page held by the chosen artist into a label and queues a
            background re-fetch so each track is re-credited to its real per-track artist (instead of the label name).
          </p>
        </div>
        <EntityPicker fixedType="artist" processing={processing} onPick={fixArtistMismatches} />
      </div>
      <div className="mislabeled-flag">
        <div className="mislabeled-flag-text">
          <span>Fix a Bandcamp page by URL:</span>
          <p className="mislabeled-help">
            The same fix as above, but targeted at one Bandcamp page by its URL. Looks up that page; if it is really a
            label, converts it into a label and queues a re-fetch to re-attribute its tracks to their real artists.
          </p>
          <input
            type="text"
            value={fixUrl}
            placeholder="https://label.bandcamp.com/"
            disabled={processing}
            onChange={(e) => setFixUrl(e.target.value)}
            style={{ minWidth: 280 }}
          />
        </div>
        <button type="button" disabled={processing || !fixUrl.trim()} onClick={fixByUrl}>
          Fix Bandcamp page
        </button>
      </div>
      {mismatches.length > 0 && (
        <div className="mislabeled-mismatches">
          <h6>Suspected wrong artist mappings ({mismatches.length})</h6>
          <p className="mislabeled-help">
            Bandcamp pages imported as artists whose name barely matches their subdomain — usually label pages whose
            releases were collapsed onto a single artist. For each row, “Fix” converts that page into a label and queues
            a re-fetch so its tracks are re-attributed to their real artists; “Ignore” dismisses the suggestion so it
            won’t be flagged again.
          </p>
          {mismatches.map((m) => (
            <div key={m.storeArtistId} className="mislabeled-item">
              <div className="mislabeled-info">
                <div>
                  <strong>
                    <BandcampLink url={m.url}>{m.currentName}</BandcampLink>
                  </strong>{' '}
                  <span className="muted">(artist {m.artistId})</span>
                  <span className="mislabeled-reason">subdomain “{m.subdomain}”</span>
                </div>
                <div className="muted mislabeled-url">
                  <BandcampLink url={m.url}>{m.url || '—'}</BandcampLink>
                </div>
                <div className="muted">similarity {m.similarity}</div>
              </div>
              <div className="mislabeled-actions">
                <button type="button" disabled={processing} onClick={() => fixMismatch(m.storeArtistId)}>
                  Fix
                </button>
                <button type="button" disabled={processing} onClick={() => ignoreMismatch(m.storeArtistId)}>
                  Ignore
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      <h6 className="mislabeled-list-heading">Suspected mislabeled {type}s ({entities.length})</h6>
      <p className="mislabeled-help">
        These are the {type}s detected as mislabeled (the reason is shown on each row). “Inspect” opens the {type} and
        lists every track credited to it so you can reassign them to the right artist or label; “Ignore” hides this row
        until it is detected again.
      </p>
      {entities.length === 0 && <div>No suspected mislabeled {type}s found.</div>}
      {entities.map((entity) => (
        <div key={entity.id} className="mislabeled-item">
          <div className="mislabeled-info">
            <div>
              <strong>
                <BandcampLink url={entity.url}>{entity.name}</BandcampLink>
              </strong>{' '}
              <span className="muted">({entity.id})</span>
              <span className="mislabeled-reason">{REASON_LABELS[entity.reason] || entity.reason}</span>
            </div>
            <div className="muted mislabeled-url">
              <BandcampLink url={entity.url}>{entity.url || '—'}</BandcampLink>
            </div>
            <div className="muted">
              {entity.trackCount} track{entity.trackCount === 1 ? '' : 's'}
              {type === 'artist' ? ` · ${entity.releaseCount} release${entity.releaseCount === 1 ? '' : 's'}` : ''}
              {entity.similarity != null ? ` · similarity ${entity.similarity}` : ''}
            </div>
          </div>
          <div className="mislabeled-actions">
            <button type="button" disabled={processing} onClick={() => inspect(entity)}>
              Inspect
            </button>
            <button type="button" disabled={processing} onClick={() => ignore(entity)}>
              Ignore
            </button>
          </div>
        </div>
      ))}
    </div>
  )

  const renderDetail = () => {
    const groups = groupTracksByRelease(tracks)
    return (
      <div className="mislabeled-detail">
        <div className="mislabeled-detail-header">
          <div>
            <h2>
              {type === 'artist' ? 'Artist' : 'Label'}:{' '}
              <BandcampLink url={selected!.url}>{selected!.name}</BandcampLink>{' '}
              <span className="muted">({selected!.id})</span>
            </h2>
            <div className="muted mislabeled-url">
              <BandcampLink url={selected!.url}>{selected!.url}</BandcampLink>
            </div>
          </div>
          <div className="mislabeled-actions">
            {type === 'artist' && (
              <button
                type="button"
                disabled={processing}
                onClick={convertToLabel}
                title="Turn this artist into a label of the same name: re-credit every track to the label, move its followers across, retire the artist, and queue a re-fetch so tracks are re-attributed to their real per-track artists."
              >
                Convert to label
              </button>
            )}
            {type === 'artist' && (
              <button
                type="button"
                disabled={processing}
                onClick={removeUrl}
                title="Clear just this artist's Bandcamp page URL while keeping the artist and all its tracks. Use when the artist is legitimate but was wrongly linked to a Bandcamp page."
              >
                Remove URL from artist
              </button>
            )}
            <button
              type="button"
              disabled={processing}
              onClick={cleanup}
              title="Clear this entity's bogus Bandcamp URL so a future import can't re-absorb tracks onto it, then delete it entirely if nothing references it anymore (no tracks and no followers left). Run it after reassigning its tracks away."
            >
              Clean up source
            </button>
            <button
              type="button"
              disabled={processing}
              onClick={() => setSelected(null)}
              title="Return to the list without making changes."
            >
              Back to list
            </button>
          </div>
        </div>
        <div className="mislabeled-help">
          <p>
            Each track below is currently credited to this {type}. Reassign the ones that belong elsewhere, then tidy up
            this source:
          </p>
          <ul>
            <li>
              <strong>Reassign to</strong> (single track) / <strong>Reassign all tracks to</strong> (whole release):
              moves the track(s) to the artist(s) or label they really belong to — each track gains the chosen credit(s)
              and loses this one. Pick an existing artist/label, or type a name and choose “Create new artist” to
              reassign to a brand-new artist. For a single track you can add several targets before applying to credit it
              to multiple artists (a collaboration) at once.
            </li>
            {type === 'artist' && (
              <li>
                <strong>Convert to label</strong>: use when this “artist” is really a label whose releases are by various
                artists. Turns it into a label, moves its followers across, retires the artist, and queues a re-fetch so
                each track is re-credited to its real artist.
              </li>
            )}
            {type === 'artist' && (
              <li>
                <strong>Remove URL from artist</strong>: clears just this artist’s Bandcamp page URL (so a future import
                won’t re-absorb tracks onto it) while keeping the artist and all its track credits. Use when the artist
                is legitimate but was wrongly linked to a Bandcamp page.
              </li>
            )}
            <li>
              <strong>Clean up source</strong>: clears this {type}’s bogus Bandcamp URL (so a future import won’t
              re-absorb tracks onto it) and deletes the {type} entirely if nothing references it anymore — i.e. it has no
              tracks and no followers left; otherwise the {type} is kept with its URL cleared. Run it after you’ve
              reassigned its tracks away.
            </li>
          </ul>
        </div>

        {tracksLoading ? (
          <div>Loading tracks…</div>
        ) : tracks.length === 0 ? (
          <div>No tracks remain attributed to this {type}. You can clean up the source now.</div>
        ) : (
          groups.map((group) => (
            <div className="mislabeled-release-group" key={group.releaseId == null ? 'none' : group.releaseId}>
              <div className="mislabeled-release-header">
                <strong>
                  Release: <BandcampLink url={group.releaseUrl}>{group.releaseName || group.releaseUrl || '—'}</BandcampLink>{' '}
                  <span className="muted">
                    ({group.tracks.length} track{group.tracks.length === 1 ? '' : 's'})
                  </span>
                </strong>
                {group.releaseId != null && (
                  <label className="mislabeled-release-reassign">
                    <span>Reassign all tracks to:</span>
                    <EntityPicker
                      fixedType="artist"
                      processing={processing}
                      onPick={(target) => reassignRelease(group, target)}
                    />
                  </label>
                )}
              </div>
              <table className="mislabeled-tracks">
                <thead>
                  <tr>
                    <th>Track</th>
                    <th>Current credits</th>
                    <th>Reassign to</th>
                  </tr>
                </thead>
                <tbody>
                  {group.tracks.map((track) => (
                    <tr key={track.id}>
                      <td>
                        <BandcampLink url={track.trackUrl}>{track.title}</BandcampLink>
                        {track.version ? ` (${track.version})` : ''}
                        {track.role ? <span className="muted"> · {track.role}</span> : null}
                      </td>
                      <td className="muted">{formatArtists(track.artists)}</td>
                      <td>
                        <TrackReassign
                          processing={processing}
                          onReassign={(targets, onApplied) => reassign(track, targets, onApplied)}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))
        )}
      </div>
    )
  }

  return (
    <div className="page-container scroll-container admin-mislabeled">
      <AdminTabs />
      <div className="admin-mislabeled-header">
        <h1>Mislabeled Artists &amp; Labels</h1>
      </div>

      <div className="tabs">
        <button className={type === 'artist' ? 'active' : ''} disabled={processing} onClick={() => setType('artist')}>
          Artists
        </button>
        <button className={type === 'label' ? 'active' : ''} disabled={processing} onClick={() => setType('label')}>
          Labels
        </button>
      </div>

      {loading ? <div>Loading…</div> : selected ? renderDetail() : renderList()}
    </div>
  )
}

export default AdminMislabeled
