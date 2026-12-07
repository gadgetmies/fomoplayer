/** One element of GET /api/me/ignores/artists: `queryUserArtistIgnores` in back/routes/users/db.js. */
export interface ArtistIgnore {
  id: number
  name: string
}

/** One element of GET /api/me/ignores/labels: `queryUserLabelIgnores` in back/routes/users/db.js. */
export interface LabelIgnore {
  id: number
  name: string
}

/** One element of GET /api/me/ignores/artists-on-labels: `queryUserArtistOnLabelIgnores` in back/routes/users/db.js. */
export interface ArtistOnLabelIgnore {
  artist: { id: number; name: string }
  label: { id: number; name: string }
}
