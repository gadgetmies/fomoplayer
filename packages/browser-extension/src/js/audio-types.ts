// A queued Bandcamp track as the service worker builds it and the audio host plays it.
export interface AudioTrack {
  bandcampId: string
  fomoplayerTrackId: number | string | null
  audioUrl: string
  title: string
  artist: string
  releaseTitle: string
  releaseUrl: string
  releaseArtUrl: string | null
  trackUrl: string
  artistUrl: string
  labelUrl: string | null
  durationMs: number
}

// The audio host's published state (`audio:state` broadcasts and `bandcampAudioState` in storage).
export interface AudioState {
  queue: AudioTrack[]
  index: number
  playing: boolean
  position: number
  duration: number
  loading: boolean
  error: string | null
  _lastBroadcastPosition?: number
}
