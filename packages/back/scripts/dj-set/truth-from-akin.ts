#!/usr/bin/env node

// Builds DJ set ground truth from a track-feature-extractor ("akin") catalog
// render, for evaluating scripts/dj-set/tracklist.ts.
//
// The render's timeline_snapshot gives every track's placement in the mix:
// its track-local -> set map (startMs + (ms - startNativeMs) * stretch, the
// same uniform placement the dj-automation renderer uses) and the transition
// regions around it. Each play is reconstructed from the catalog the way the
// render made it:
// - a track sounds from the start of the transition region into it to the end
//   of the region out of it (a track entered and left on the same cue is
//   collapsed to one second in the timeline but still plays through both);
// - beat jumps (set_beat_jump) cut or replay bars of the track, so the edited
//   time the map yields is mapped back to the original track positions;
// - layers (set_layer: a borrowed track or its stems over a backbone track)
//   are not in the timeline: the source cue (src_cue_index) is pinned to the
//   backbone cue plus offset, the source is beat-locked to the backbone, and
//   it is audible where its authored volume lanes are above zero over the
//   canvas window (store._layer_window_frame, spine _render_layer).
// Each catalog track is mapped to
// the fomoplayer track ids it may be matched as: by the Beatport id in its
// file name, by ISRC, and by artist + title when neither yields a track.
//
// Usage (DATABASE_URL = production, for tracks and previews; which previews
// have fingerprints is read from the analyser's local fingerprint database,
// LOCAL_FINGERPRINT_DATABASE_URL; both connections are read-only):
//   node --import tsx scripts/dj-set/truth-from-akin.ts --catalog=/Volumes/DJ/AKIN/tracks.akincatalog \
//     --render-id=564 --output=s30-564.truth.json
// or, for a render made outside the catalog, its timeline in the same shape
// as set_render.timeline_snapshot (the catalog still resolves track files):
//   node --import tsx scripts/dj-set/truth-from-akin.ts --catalog=... --timeline=truth-timeline.json \
//     --audio=final.wav --output=variant.truth.json
//
// Needs the sqlite3 CLI.

import { execFileSync } from 'child_process'
import fs = require('fs')
import sql from 'sql-template-strings'
import { pg, assertReadOnly } from './lib/read-only-db'
import { openLocalFingerprints } from './lib/local-fingerprints'
import { parseArgs } from './lib/args'
import { layerAudibleFractions, editedToOriginal, overlapMs } from './lib/akin-geometry'
import type { Run } from './lib/akin-geometry'
import type { TruthPlay } from './lib/types'

// What the sqlite catalog and the render's timeline snapshot hold (only the fields read here).
interface CatalogTrack {
  track_path?: string
  track_isrc?: string | null
  title?: string
  artist?: string
}

interface CatalogGrid extends CatalogTrack {
  bpm: number
  cues: Map<number, number>
}

interface TimelineTrack {
  trackId: number
  row: number
  artist: string
  title: string
  startMs: number
  endMs: number
  startNativeMs: number
  stretch: number
}

interface Timeline {
  tracks: TimelineTrack[]
  transitionRegions?: { afterRow: number; startMs: number; endMs: number }[]
  totalMs: number
}

interface Render {
  render_id: number | null
  set_id?: number
  file_path: string | null
  snapshot?: string
  timeline_snapshot: string
  set_name: string
}

// One play of the set before the fomoplayer tracks are looked up.
interface Span {
  row: number | string
  catalogTrack: CatalogTrack
  artist: string
  title: string
  startSeconds: number
  endSeconds: number
  tempoFactor: number
  nativeSegmentsMs: Run[]
  extra: { layer?: boolean; stems?: string | null; backboneRow?: number; beatJumps?: number }
}

// Rows of the sqlite CLI's JSON output.
type SqliteRow = Record<string, any> // the catalog schema is not typed

const sqliteJson = (catalog: string, query: string): SqliteRow[] => {
  const out = execFileSync('sqlite3', ['-readonly', '-json', catalog, query], { encoding: 'utf8', maxBuffer: 1 << 28 })
  return out.trim() ? JSON.parse(out) : []
}

const integerLiteral = (value: unknown) => {
  const n = Number(value)
  if (!Number.isInteger(n)) throw new Error(`not an integer: ${value}`)
  return n
}

// Beatport downloads end in the track id ("..._(Original_Mix)_18161943.mp3");
// some library files start with it ("4A - 87 - 599465_Timewarp_...").
const beatportIdsFromPath = (path: string | undefined) => {
  const name = (path || '').split('/').pop() as string
  const ids = new Set<string>()
  const trailing = name.match(/_(\d{4,9})\.[a-z0-9]+$/i)
  if (trailing) ids.add(trailing[1])
  const leading = name.match(/(?:^|- )(\d{4,9})_/)
  if (leading) ids.add(leading[1])
  return [...ids]
}

// Normalised titles at least this long are unlikely to belong to another song.
const DISTINCTIVE_TITLE_LENGTH = 10

const normalise = (value: string | undefined) => (value || '').toLowerCase().replace(/[^a-z0-9]/g, '')
const firstArtist = (artist: string | undefined) => (artist || '').split(/,|&| feat\.? | ft\.? | x /i)[0]
const titleWithoutVersion = (title: string | undefined) => (title || '').replace(/\s*[([].*$/, '').trim()

const trackIdsFor = async (catalogTrack: CatalogTrack) => {
  const ids = new Set<number>()
  const beatportIds = beatportIdsFromPath(catalogTrack.track_path)
  if (beatportIds.length > 0) {
    const rows = await pg.queryRowsAsync<{ track_id: number }>(sql`
      SELECT DISTINCT st.track_id
      FROM store__track st NATURAL JOIN store s
      WHERE s.store_name = 'Beatport' AND st.store__track_store_id = ANY(${beatportIds})`)
    rows.forEach((r) => ids.add(r.track_id))
  }
  if (catalogTrack.track_isrc) {
    const rows = await pg.queryRowsAsync<{ track_id: number }>(sql`SELECT track_id FROM track WHERE track_isrc = ${catalogTrack.track_isrc}`)
    rows.forEach((r) => ids.add(r.track_id))
  }
  if (ids.size === 0) {
    // Mashups and edits carry no ids. Their title may include the version,
    // fomoplayer stores it separately, so compare the bare title. Store
    // credits differ between releases (VIER – LOOK AT THE TREES is credited
    // to its features on Beatport), so a distinctive title alone also counts.
    const title = normalise(titleWithoutVersion(catalogTrack.title))
    const rows = await pg.queryRowsAsync<{ track_id: number }>(sql`
      SELECT DISTINCT t.track_id
      FROM track t NATURAL JOIN track__artist NATURAL JOIN artist
      WHERE regexp_replace(lower(t.track_title), '[^a-z0-9]', '', 'g') = ${title}
        AND (regexp_replace(lower(artist_name), '[^a-z0-9]', '', 'g') = ${normalise(firstArtist(catalogTrack.artist))}
             OR ${title.length >= DISTINCTIVE_TITLE_LENGTH})`)
    rows.forEach((r) => ids.add(r.track_id))
  }
  return [...ids]
}

let localFingerprints: Awaited<ReturnType<typeof openLocalFingerprints>> | null = null

const previewsFor = async (trackIds: number[]) => {
  if (trackIds.length === 0) return []
  const previews = await pg.queryRowsAsync<{
    track_id: number
    preview_id: number
    start_ms: number | null
    end_ms: number | null
  }>(sql`
      SELECT st.track_id, stp.store__track_preview_id AS preview_id
           , stp.store__track_preview_start_ms AS start_ms, stp.store__track_preview_end_ms AS end_ms
      FROM store__track st NATURAL JOIN store__track_preview stp
      WHERE st.track_id = ANY(${trackIds})`)
  localFingerprints = localFingerprints || (await openLocalFingerprints())
  const fingerprinted = await localFingerprints.db.queryRowsAsync<{ preview_id: number }>(sql`
      SELECT store__track_preview_id AS preview_id FROM store__track_preview_fingerprint_meta
      WHERE store__track_preview_id = ANY(${previews.map((p) => p.preview_id)}::INTEGER[])
        AND store__track_preview_fingerprint_count > 0`)
  const ids = new Set(fingerprinted.map((r) => Number(r.preview_id)))
  return previews.map((p) => ({ ...p, fingerprinted: ids.has(Number(p.preview_id)) }))
}

// The transition regions are the automation windows: the outgoing track plays
// to the end of its region and the incoming one opens at its start.
const audibleSpanMs = (t: TimelineTrack, timeline: Timeline) => {
  const regions = timeline.transitionRegions || []
  const into = regions.find((x) => x.afterRow === t.row - 1)
  const outOf = regions.find((x) => x.afterRow === t.row)
  return {
    startMs: into ? Math.min(t.startMs, into.startMs) : t.startMs,
    endMs: outOf ? Math.max(t.endMs, outOf.endMs) : t.endMs,
  }
}

const beatJumpsByRow = (catalog: string, setId: number | undefined | null) => {
  const byRow = new Map<number, { positionMs: number; sizeBars: number }[]>()
  if (setId === undefined || setId === null) return byRow
  for (const j of sqliteJson(
    catalog,
    `SELECT position, position_ms, size_bars FROM set_beat_jump WHERE set_id = ${integerLiteral(setId)} ORDER BY position, seq`,
  )) {
    if (!byRow.has(j.position)) byRow.set(j.position, [])
    byRow.get(j.position)!.push({ positionMs: Number(j.position_ms), sizeBars: Number(j.size_bars) })
  }
  return byRow
}

// Beat-locking plays a source at the backbone's tempo; catalog BPMs may be
// half or double time (87 vs 174), so use the octave nearest the backbone's.
const sameOctave = (bpm: number, reference: number) => {
  let b = bpm
  while (b < reference / Math.SQRT2) b *= 2
  while (b > reference * Math.SQRT2) b /= 2
  return b
}

const catalogGrid = (catalog: string, trackId: number): CatalogGrid => {
  const [track] = sqliteJson(
    catalog,
    `SELECT t.track_artist AS artist, t.track_title AS title, t.track_path, t.track_isrc,
            COALESCE(g.bpm, t.track_bpm) AS bpm, COALESCE(t.track_grid_offset_ms, 0) AS grid_offset_ms
     FROM track t LEFT JOIN track_beat_grid g USING (track_id) WHERE t.track_id = ${integerLiteral(trackId)}`,
  )
  const cues = new Map<number, number>(
    sqliteJson(catalog, `SELECT cue_index, position_ms FROM track_cue WHERE track_id = ${integerLiteral(trackId)}`).map(
      (c): [number, number] => [c.cue_index, c.position_ms + track.grid_offset_ms],
    ),
  )
  return { ...track, bpm: Number(track.bpm), cues }
}

const layerLanes = (catalog: string, layerId: number) =>
  Object.fromEntries(
    sqliteJson(
      catalog,
      `SELECT param_id, control_points_json FROM set_layer_lane WHERE layer_id = ${integerLiteral(layerId)} AND side = 'a'`,
    ).map((l) => [l.param_id, JSON.parse(l.control_points_json)]),
  )

// The enabled layers of the render's set that the render included (its
// snapshot lists them by artist and title), placed in set time through the
// backbone's timeline row.
const layerPlays = (catalog: string, render: Render, timeline: Timeline): Span[] => {
  const rendered: { artist: string; title: string }[] = JSON.parse(render.snapshot || '{}').metadata?.layers || []
  if (rendered.length === 0) return []
  const renderedKeys = new Set(rendered.map((l) => `${l.artist}\u0000${l.title}`))
  const layers = sqliteJson(
    catalog,
    `SELECT l.*, c.start_bar, c.end_bar, c.anchor_bar
     FROM set_layer l LEFT JOIN set_layer_canvas c USING (layer_id)
     WHERE l.set_id = ${integerLiteral(render.set_id)} AND l.enabled = 1 AND c.layer_id IS NOT NULL`,
  )
  const rowByTrack = new Map(timeline.tracks.map((t) => [t.trackId, t]))
  const plays: Span[] = []
  for (const layer of layers) {
    const backboneRow = rowByTrack.get(layer.backbone_track_id)
    if (!backboneRow) continue
    const backbone = catalogGrid(catalog, layer.backbone_track_id)
    const source = catalogGrid(catalog, layer.source_track_id)
    if (!renderedKeys.has(`${source.artist}\u0000${source.title}`)) continue
    const alignCueMs = backbone.cues.get(layer.tgt_cue_index)
    if (alignCueMs === undefined || !backbone.bpm || !source.bpm) continue
    // Backbone-native ms: the ALIGN pin and the canvas window around it.
    const barMs = 240000 / backbone.bpm
    const pinMs = alignCueMs + Number(layer.offset_value) * (layer.offset_unit === 'bars' ? barMs : barMs / 4)
    const windowStartMs = Math.max(0, pinMs - Math.max(0, layer.anchor_bar - layer.start_bar) * barMs)
    const windowEndMs = pinMs + Math.max(0, layer.end_bar - layer.anchor_bar) * barMs
    const stems = (layer.stems || '').split(',').filter(Boolean)
    // The source cue lands on the pin; source ms per backbone ms while
    // beat-locked at the backbone's tempo.
    const sourceCueMs = source.cues.get(layer.src_cue_index) ?? 0
    const ratio = backbone.bpm / sameOctave(source.bpm, backbone.bpm)
    const toSource = (backboneMs: number) => sourceCueMs + (backboneMs - pinMs) * ratio
    // Before its start the source is silent.
    const sourceStartMs = pinMs - sourceCueMs / ratio
    const audible = layerAudibleFractions(layerLanes(catalog, layer.layer_id), stems)
      .map(([a, b]): Run => [
        Math.max(sourceStartMs, windowStartMs + a * (windowEndMs - windowStartMs)),
        windowStartMs + b * (windowEndMs - windowStartMs),
      ])
      .filter(([a, b]) => b > a)
    if (audible.length === 0) continue
    const toSetSeconds = (nativeMs: number) =>
      (backboneRow.startMs + (nativeMs - backboneRow.startNativeMs) * backboneRow.stretch) / 1000
    plays.push({
      row: `L${layer.layer_id}`,
      catalogTrack: source,
      artist: source.artist as string,
      title: source.title as string,
      startSeconds: toSetSeconds(audible[0][0]),
      endSeconds: toSetSeconds(audible[audible.length - 1][1]),
      tempoFactor: ratio / backboneRow.stretch,
      nativeSegmentsMs: audible.map(([a, b]): Run => [toSource(a), toSource(b)]),
      extra: { layer: true, stems: stems.join(',') || null, backboneRow: backboneRow.row },
    })
  }
  return plays
}

const main = async () => {
  const args = parseArgs(process.argv.slice(2))
  if (!args.catalog || !(args['render-id'] || args.timeline) || !args.output) {
    throw new Error(
      'usage: truth-from-akin.ts --catalog=<path> (--render-id=<id> | --timeline=<file> --audio=<file>) --output=<file>',
    )
  }
  await assertReadOnly()
  const catalog = args.catalog as string
  const output = args.output as string
  let render: Render
  if (args.timeline) {
    render = {
      render_id: null,
      file_path: (args.audio as string | undefined) || null,
      timeline_snapshot: fs.readFileSync(args.timeline as string, 'utf8'),
      set_name: args.timeline as string,
    }
  } else {
    const renderId = integerLiteral(args['render-id'])
    ;[render] = sqliteJson(
      catalog,
      `SELECT r.render_id, r.set_id, r.file_path, r.snapshot, r.timeline_snapshot, s.set_name
       FROM set_render r JOIN track_set s USING (set_id) WHERE r.render_id = ${renderId}`,
    ) as Render[]
    if (!render) throw new Error(`render ${renderId} not found`)
  }
  const timeline: Timeline = JSON.parse(render.timeline_snapshot)

  const jumpsByRow = beatJumpsByRow(catalog, render.set_id)
  const spans: Span[] = timeline.tracks.map((t) => {
    const [catalogTrack] = sqliteJson(
      catalog,
      `SELECT track_path, track_isrc FROM track WHERE track_id = ${integerLiteral(t.trackId)}`,
    )
    // The mix plays native audio 1 / stretch times as fast: a set second
    // covers 1 / stretch track seconds, which is the matcher's tempo factor.
    const tempoFactor = 1 / t.stretch
    const audibleMs = audibleSpanMs(t, timeline)
    // Before its start the track is silent.
    const startMs = Math.max(audibleMs.startMs, t.startMs - t.startNativeMs / tempoFactor)
    const { endMs } = audibleMs
    const toNative = (setMs: number) => t.startNativeMs + (setMs - t.startMs) * tempoFactor
    const editedMs: Run = [toNative(startMs), toNative(endMs)]
    const jumps = jumpsByRow.get(t.row)
    const grid = jumps ? catalogGrid(catalog, t.trackId) : null
    return {
      row: t.row,
      catalogTrack: { ...catalogTrack, artist: t.artist, title: t.title },
      artist: t.artist,
      title: t.title,
      startSeconds: startMs / 1000,
      endSeconds: endMs / 1000,
      tempoFactor,
      nativeSegmentsMs: jumps ? editedToOriginal(editedMs, jumps, (grid as CatalogGrid).bpm) : [editedMs],
      extra: jumps ? { beatJumps: jumps.length } : {},
    }
  })
  if (render.snapshot) spans.push(...layerPlays(catalog, render, timeline))

  const plays: TruthPlay[] = []
  for (const span of spans) {
    const { row, artist, title, startSeconds, endSeconds, tempoFactor, nativeSegmentsMs } = span
    const trackIds = await trackIdsFor(span.catalogTrack)
    const previews = (await previewsFor(trackIds)).map((p) => ({
      previewId: p.preview_id,
      trackId: p.track_id,
      startSeconds: p.start_ms === null ? null : p.start_ms / 1000,
      endSeconds: p.end_ms === null ? null : p.end_ms / 1000,
      fingerprinted: p.fingerprinted,
    }))
    // Recognisable only where the played part of the track overlaps a
    // fingerprinted preview window.
    const overlapSeconds = Math.max(
      0,
      ...previews
        .filter((p) => p.fingerprinted && p.startSeconds !== null)
        .map((p) => overlapMs(nativeSegmentsMs, [(p.startSeconds as number) * 1000, (p.endSeconds as number) * 1000]) / 1000),
    )
    const toSeconds = (ms: number) => Math.round(ms) / 1000
    plays.push({
      row,
      artist,
      title,
      startSeconds,
      endSeconds,
      tempoFactor,
      // Where the play starts in the track (set time startSeconds) and the
      // original track ranges it plays, in playback order.
      nativeStartSeconds: toSeconds(nativeSegmentsMs[0][0]),
      nativeEndSeconds: toSeconds(nativeSegmentsMs[nativeSegmentsMs.length - 1][1]),
      nativeSegmentsSeconds: nativeSegmentsMs.map(([a, b]) => [toSeconds(a), toSeconds(b)]),
      trackIds,
      previews,
      previewOverlapSeconds: overlapSeconds,
      ...span.extra,
    })
  }

  const truth = {
    set: render.set_name,
    renderId: render.render_id,
    audioPath: render.file_path,
    durationSeconds: timeline.totalMs / 1000,
    plays,
  }
  fs.writeFileSync(output, JSON.stringify(truth, null, 1))
  for (const p of plays) {
    console.log(
      `${String(p.row).padStart(2)} ${p.startSeconds.toFixed(0).padStart(5)}–${p.endSeconds.toFixed(0).padEnd(5)} ` +
        `×${p.tempoFactor.toFixed(3)} overlap ${
          p.previewOverlapSeconds === null ? '  ?' : p.previewOverlapSeconds.toFixed(0).padStart(3)
        } s native ${p.nativeSegmentsSeconds.map(([a, b]) => `${a.toFixed(0)}–${b.toFixed(0)}`).join(',')} ` +
        `ids [${p.trackIds.join(',')}] ${p.artist} – ${p.title}`,
    )
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
