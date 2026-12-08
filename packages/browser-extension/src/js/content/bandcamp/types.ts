// A track of a Bandcamp release page (`trackinfo[]` of `TralbumData`). Only the fields read by the extension are named.
export interface BandcampTrackInfo {
  id?: number | string
  track_id?: number | string
  item_id?: number | string
  title?: string
  title_link?: string
  artist?: string
  duration?: number
  duration_ms?: number
  file?: Record<string, string> | null
  [key: string]: unknown
}

// A Bandcamp release as read from the page (`TralbumData`, the wishlist blob or a feed entry).
export interface BandcampRelease {
  id?: number | string
  url?: string
  item_url?: string
  item_id?: number | string
  artist?: string
  band_name?: string
  art_id?: number | string
  album_release_date?: string
  album_title?: string
  title?: string
  label_url?: string
  pageType?: 'label' | 'artist'
  pageName?: string | null
  current?: {
    title?: string
    release_date?: string
    publish_date?: string
    band_id?: number | string
    label_url?: string
    [key: string]: unknown
  }
  trackinfo?: BandcampTrackInfo[]
  [key: string]: unknown
}
