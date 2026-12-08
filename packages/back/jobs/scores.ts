import shared = require('fomoplayer_shared')
const pg = shared.db.pg
import sql from 'sql-template-strings'

export const updateDateAddedScore = async () => {
  await pg.queryAsync(
    // language=PostgreSQL
    sql`-- updateDateAddedScore
    REFRESH MATERIALIZED VIEW track_date_added_score
    `,
  )

  return { success: true }
}

export const updateDateReleasedScore = async () => {
  await pg.queryAsync(
    // language=PostgreSQL
    sql`--updateDateReleasedScore
    REFRESH MATERIALIZED VIEW track_date_released_score
    `,
  )

  return { success: true }
}

export const updateDatePublishedScore = async () => {
  await pg.queryAsync(
    // language=PostgreSQL
    sql`--updateDateReleasedScore
    REFRESH MATERIALIZED VIEW track_date_published_score
    `,
  )

  return { success: true }
}

export const updatePurchasedScores = async () => {
  await pg.queryAsync(
    // language=PostgreSQL
    sql`--updateDateReleasedScore
    REFRESH MATERIALIZED VIEW user_label_scores;
    `,
  )
  await pg.queryAsync(
    // language=PostgreSQL
    sql`--updateDateReleasedScore
    REFRESH MATERIALIZED VIEW user_artist_scores;
    `,
  )

  return { success: true }
}

export const updateArtistCollaborationScores = async () => {
  await pg.queryAsync(
    // language=PostgreSQL
    sql`-- updateArtistCollaborationScores
    REFRESH MATERIALIZED VIEW CONCURRENTLY artist_collaboration
    `,
  )

  return { success: true }
}

export const updateArtistLabelTrackCounts = async () => {
  await pg.queryAsync(
    // language=PostgreSQL
    sql`-- updateArtistLabelTrackCounts
    REFRESH MATERIALIZED VIEW CONCURRENTLY artist_label_track_count
    `,
  )

  return { success: true }
}
