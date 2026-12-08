// A play of one track in a DJ set, as `stitch` produces it and `refine` re-scores it.
export interface MatchPlay {
  trackId: number
  previewIds: number[]
  startSeconds: number
  endSeconds: number
  anchorSeconds: number
  tempoFactor: number
  score: number
  maxWindowScore: number
  windows: number
}

// A fingerprint file of a set (analyser/fingerprint_set.py).
export interface SetFingerprintFile {
  source?: string
  durationSeconds: number
  fingerprints: { hash: string | number; position: number }[]
}

// One matcher row of a window (routes/shared/db/fingerprint-matching).
export interface MatchRow {
  store__track_preview_id: number | string
  track_id: number | string
  peak_tempo_factor: number
  peak_offset_seconds: number
  match_score: number
}

export interface TracklistPlay extends MatchPlay {
  name?: string
  previewId?: number
  fineAnchorSeconds?: number
  alternates: { trackId: number; previewId?: number; score?: number; name?: string }[]
}

// What tracklist.ts writes and evaluate.ts reads.
export interface Tracklist {
  plays: TracklistPlay[]
  windows?: { startSeconds: number; endSeconds: number; rows?: MatchRow[] }[]
}

export interface TruthPreview {
  previewId: number
  trackId: number
  startSeconds: number | null
  endSeconds: number | null
  fingerprinted: boolean
}

export interface TruthPlay {
  row: number | string
  artist: string
  title: string
  startSeconds: number
  endSeconds: number
  tempoFactor: number
  nativeStartSeconds: number
  nativeEndSeconds: number
  nativeSegmentsSeconds: [number, number][]
  trackIds: number[]
  previews: TruthPreview[]
  previewOverlapSeconds: number
  layer?: boolean
  stems?: string | null
  backboneRow?: number
  beatJumps?: number
}

// A lane of an automation: [normalised time, level] points.
export type Lane = [number, number][]

export interface TruthTransition {
  index: number
  crossoverSeconds: number
  base: string
  runInBars: number
  tailBars: number
  soloSeconds?: number | null
  soloTargetSeconds?: number | null
  outgoingRow: number
  incomingRow: number
  outgoingTrackId: number
  incomingTrackId: number
  outCueSeconds: number
  inCueSeconds: number
  incomingBeatSeconds: number
  windowStartSeconds: number
  windowSeconds: number
  lanes: { volA?: Lane; volB?: Lane }
}

export interface Truth {
  plays: TruthPlay[]
  transitions?: TruthTransition[]
}
