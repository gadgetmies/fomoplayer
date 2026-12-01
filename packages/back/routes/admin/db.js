const sql = require('sql-template-strings')
const pg = require('fomoplayer_shared').db.pg
const logger = require('fomoplayer_shared').logger(__filename)
const R = require('ramda')
const BPromise = require('bluebird')
const config = require('../../config')
const { STORAGE_ROUTE_PREFIX } = require('../shared/minio')
const { matchFingerprints } = require('../shared/db/fingerprint-matching')
const {
  getCachedMislabeled,
  ignoreCachedMislabeled,
  flagMislabeledById,
} = require('../shared/db/bandcampMislabeledCache')
const { ensureLabelExists, refreshTrackDetails } = require('../shared/db/store')
const {
  enqueueLabelArtistRefetch,
  enqueueArtistTrackRefetch,
  getArtistNameMismatches,
  ignoreArtistNameMismatch,
  clearArtistNameMismatch,
  getStoreArtistById,
  getStoreArtistByUrl,
  getBandcampStoreArtistsForArtist,
} = require('../stores/bandcamp/db')
const {
  static: { nameSubdomainSimilarity, getSubdomain, nameSubdomainSimilarityThreshold },
} = require('../stores/bandcamp/bandcamp-api')
const {
  getArtistSplitCandidates,
  ignoreArtistSplitCandidate,
  markArtistSplitCandidateSplit,
} = require('../shared/db/artistSplit')

const BANDCAMP_STORE_URL = 'https://bandcamp.com'

module.exports.mergeTracks = async ({ trackToBeDeleted, trackToKeep }) => {
  await pg.queryAsync(sql`
-- Merge tracks
SELECT merge_tracks(${trackToKeep}, ${trackToBeDeleted});
  `)
}

module.exports.getJobs = async () => {
  const rows = await pg.queryRowsAsync(
    // language=PostgreSQL
    sql`-- getJobs
SELECT j.job_name         AS name
     , js.job_schedule    AS schedule
     , j.job_enabled      AS enabled
     , lr.job_run_started AS "lastRunStarted"
     , lr.job_run_ended   AS "lastRunEnded"
     , lr.job_run_success AS "lastRunSuccess"
     , EXISTS (SELECT 1
               FROM job_run r
               WHERE r.job_id = j.job_id
                 AND r.job_run_ended IS NULL) AS running
FROM
  job j
  LEFT JOIN job_schedule js ON js.job_id = j.job_id
  LEFT JOIN LATERAL (SELECT job_run_started, job_run_ended, job_run_success
                     FROM job_run r
                     WHERE r.job_id = j.job_id
                     ORDER BY job_run_started DESC
                     LIMIT 1) lr ON TRUE
ORDER BY j.job_name`,
  )
  return rows.map((row) => ({
    name: row.name,
    schedule: row.schedule,
    enabled: row.enabled,
    running: row.running,
    lastRun: row.lastRunStarted
      ? { started: row.lastRunStarted, ended: row.lastRunEnded, success: row.lastRunSuccess }
      : null,
  }))
}

// Turns a job's schedule on or off. Returns the job's new state, or null when no job has this name.
module.exports.setJobEnabled = async (name, enabled) => {
  const rows = await pg.queryRowsAsync(
    // language=PostgreSQL
    sql`-- setJobEnabled
UPDATE job
SET job_enabled = ${enabled}
WHERE job_name = ${name}
RETURNING job_name AS name, job_enabled AS enabled`,
  )
  return rows[0] || null
}

module.exports.getJobRuns = async (name, limit = 20) =>
  await pg.queryRowsAsync(
    // language=PostgreSQL
    sql`-- getJobRuns
SELECT job_run_id      AS id
     , job_run_started AS started
     , job_run_ended   AS ended
     , job_run_success AS success
     , job_run_result  AS result
FROM
  job
  NATURAL JOIN job_run
WHERE job_name = ${name}
ORDER BY job_run_started DESC
LIMIT ${limit}`,
  )

module.exports.getQueryResults = async () =>
  await pg.queryRowsAsync(
    // language=PostgreSQL
    sql`
      -- Query radiator results
      SELECT job_name
           , ARRAY_AGG(JSON_BUILD_OBJECT('started', job_run_started, 'success', job_run_success, 'result',
                                         job_run_result) ORDER BY job_run_started DESC) AS results
      FROM
        job
        NATURAL JOIN job_run
      WHERE job_name LIKE '%.sql'
        AND job_run_started > NOW() - INTERVAL '1 week'
      GROUP BY job_name
    `,
  )

module.exports.getConfigs = async () =>
  await pg.queryRowsAsync(
    // language=PostgreSQL
    sql`
        -- Query radiator config
        SELECT
            radiator_config_id AS id
          , radiator_config_name AS name
          , radiator_config_lens AS lens
          , radiator_config_config AS config
        FROM
            radiator_config
    `,
  )

module.exports.storeConfig = async ({ config, lens, name }) => {
  await pg.queryAsync(
    // language=PostgreSQL
    sql`
        -- Store radiator config
        INSERT
        INTO
            radiator_config (radiator_config_name, radiator_config_lens, radiator_config_config)
        VALUES
            (${name}, ${lens}, ${config})
        ON CONFLICT (radiator_config_name) DO UPDATE
            SET
                radiator_config_lens = ${lens}
              , radiator_config_config = ${config}
    `,
  )

  const [details] = await pg.queryRowsAsync(
    // language=PostgreSQL
    sql`
        -- Query radiator config
        SELECT
            radiator_config_id     AS id
          , radiator_config_name   AS name
          , radiator_config_lens   AS lens
          , radiator_config_config AS config
        FROM
            radiator_config
        WHERE
            radiator_config_name = ${name}
    `,
  )

  return details
}

// The stored audio of a preview (aliased p), downloaded by the prefetchPreviewAudio job: the analyser reads it from
// the bucket through this path instead of downloading it from the store.
const storedAudioKey = () => sql`(SELECT a.store__track_preview_audio_object_key
   FROM store__track_preview_audio a
   WHERE a.store__track_preview_id = p.store__track_preview_id)`
const storedAudioUrl = () => sql`(${STORAGE_ROUTE_PREFIX}::TEXT || `.append(storedAudioKey()).append(')')
// With ?audio=stored a queue only serves previews whose audio is stored, so the analyser never downloads from a store.
const storedOnlyCondition = (audio) =>
  audio === 'stored' ? sql`
  AND `.append(storedAudioKey()).append(' IS NOT NULL') : sql``

module.exports.queryNextTracksToAnalyse = async ({ model, batch_size, purchased, audio }) => {
  logger.info(`Searching for ${purchased ? 'purchased' : 'new'}`)
  if (!model) throw new Error('Model not set')
  return pg.queryRowsAsync(
    // language=PostgreSQL
    sql`-- Query next tracks to analyse
SELECT track_id
     , track_isrc
     , JSON_AGG(
    JSON_BUILD_OBJECT('preview_id', store__track_preview_id,
                      'url', store__track_preview_url,
                      'start_ms', store__track_preview_start_ms,
                      'end_ms', store__track_preview_end_ms,
                      'store', store_name,
                      'store_track_id', store__track_store_id,
                      'audio_url', `.append(storedAudioUrl()).append(sql`,
                      -- Bandcamp stream URLs expire and aren't stored; the analyser
                      -- resolves them from the release page.
                      'release_url', CASE WHEN store__track_preview_url IS NULL THEN
                        (SELECT store__release_url
                         FROM release__track rt
                           JOIN store__release sr ON sr.release_id = rt.release_id
                         WHERE rt.track_id = track.track_id
                           AND sr.store_id = store.store_id
                         LIMIT 1) END)
       ) AS previews
FROM
  track
  NATURAL JOIN store__track
  NATURAL JOIN store
  NATURAL JOIN store__track_preview p
  NATURAL LEFT JOIN track__cart
  NATURAL LEFT JOIN cart
WHERE NOT EXISTS (SELECT 1 FROM store__track_preview_embedding e
                       WHERE p.store__track_preview_id = e.store__track_preview_id
                         AND store__track_preview_embedding_type = ${model})
  AND (store__track_preview_url IS NOT NULL OR store_name = 'Bandcamp')
  AND NOT store__track_preview_missing
`)
      .append(storedOnlyCondition(audio))
      .append(`
GROUP BY track_id, track_isrc`)
      // language=
      .append(purchased ? ', cart_is_purchased' : '')
      .append(' ORDER BY ')
      .append(purchased ? 'cart_is_purchased NULLS LAST,' : '').append(sql`
BOOL_OR(cart_id IS NULL) DESC,
MAX(store__track_published) DESC
LIMIT ${batch_size || 20}`),
  )
}

module.exports.upsertTrackAnalysis = async (storeTrackPreviewId, model, embedding) => {
  await pg.queryAsync(
    // language=PostgreSQL
    sql`-- Upsert preview embeddings
    INSERT
    INTO store__track_preview_embedding ( store__track_preview_id, store__track_preview_embedding_type
                                        , store__track_preview_embedding)
    VALUES (${storeTrackPreviewId}, ${model}, ${embedding})
    ON CONFLICT (store__track_preview_id, store__track_preview_embedding_type) DO UPDATE
      SET store__track_preview_embedding            = ${embedding}
        , store__track_preview_embedding_updated_at = NOW()
    `,
  )
}

module.exports.markPreviewsMissing = async (storeTrackPreviewIds) =>
  await pg.queryAsync(
    // language=PostgreSQL
    sql`-- markPreviewsMissing
UPDATE store__track_preview
SET store__track_preview_missing = TRUE
WHERE store__track_preview_id = ANY (${storeTrackPreviewIds})
`,
  )

module.exports.insertWaveforms = (waveforms) =>
  pg.queryAsync(
    // language=PostgreSQL
    sql`-- Upsert preview waveform
INSERT INTO store__track_preview_waveform ( store__track_preview_id, store__track_preview_waveform_url
                                          , store__track_preview_waveform_start_ms
                                          , store__track_preview_waveform_end_ms)
SELECT id
     , waveform_url
     , waveform_start_ms
     , waveform_end_ms
FROM
  JSON_TO_RECORDSET(
      ${JSON.stringify(waveforms)}) AS t (
                           id BIGINT
                         , waveform_url TEXT
                         , waveform_start_ms INT
                         , waveform_end_ms INT)
  `,
  )

module.exports.queryTracksWithoutWaveform = (limit, stores, audio) => {
  return pg.queryRowsAsync(
    // language=PostgreSQL
    sql`-- Query previews without waveform
SELECT store__track_id               AS id
     , store_name
     , store__track_preview_id       AS preview_id
     , store__track_preview_url      AS preview_url
     , store__track_preview_start_ms AS preview_start_ms
     , store__track_preview_end_ms   AS preview_end_ms
     , store__track_url              AS url
     , store__track_store_id         AS store_track_id
     , `.append(storedAudioUrl()).append(sql`          AS audio_url
     -- Bandcamp stream URLs expire and aren't stored; the analyser resolves
     -- them from the release page.
     , CASE WHEN store__track_preview_url IS NULL THEN
         (SELECT store__release_url
          FROM release__track rt
            JOIN store__release sr ON sr.release_id = rt.release_id
          WHERE rt.track_id = store__track.track_id
            AND sr.store_id = store.store_id
          LIMIT 1) END               AS release_url
FROM
  store__track
  NATURAL JOIN store
  NATURAL JOIN store__track_preview p
  NATURAL LEFT JOIN store__track_preview_waveform
WHERE store__track_preview_waveform_url IS NULL
  AND (${stores}::TEXT[] IS NULL OR store_name = ANY(${stores}))
  AND store__track_preview_missing IS NOT TRUE
  AND (store_name = 'Bandcamp' OR store__track_preview_url IS NOT NULL)`)
      .append(storedOnlyCondition(audio))
      .append(sql`
ORDER BY store__track_published DESC NULLS LAST
LIMIT ${limit}
    `),
  )
}

module.exports.setPreviewMissing = async (storeTrackPreviewId) =>
  pg.queryAsync(
    // language=PostgreSQL
    sql`UPDATE store__track_preview
SET store__track_preview_missing = TRUE
WHERE store__track_preview_id = ${storeTrackPreviewId}
`,
  )

module.exports.updateTrackDetailsForPreviewTracks = async (previews) => {
  const previewIds = previews.map(R.prop('id'))
  await BPromise.using(pg.getTransaction(), async (tx) => {
    await tx.queryAsync("SET statement_timeout TO '5min'")
    await tx.queryAsync(
      // language=PostgreSQL
      sql`-- updateTrackDetailsForPreviewTracks
      WITH tracks AS (SELECT track_id
                      FROM
                        track
                        NATURAL JOIN store__track
                        NATURAL JOIN store__track_preview
                      WHERE store__track_preview_id = ANY (${previewIds}))
      INSERT
      INTO track_details (track_id, track_details_updated, track_details)
        (SELECT track_id, NOW(), ROW_TO_JSON(track_details(ARRAY_AGG(track_id)))
         FROM
           tracks
         GROUP BY track_id
         LIMIT 1)
      ON CONFLICT ON CONSTRAINT track_details_track_id_key DO UPDATE
        SET track_details         = EXCLUDED.track_details
          , track_details_updated = NOW()
      `,
    )
  })

  return pg.queryRowsAsync(
    // language=PostgreSQL format=false
    sql`SELECT track_id
FROM
  track
  NATURAL JOIN store__track
  NATURAL JOIN store__track_preview
WHERE store__track_preview_id = ANY (${previewIds})
`,
  )
}

module.exports.queryNotificationAudioSamplesWithoutEmbedding = async (limit) => {
  return await pg.queryRowsAsync(
    // language=PostgreSQL
    sql`-- queryNotificationAudioSamplesWithoutEmbedding
SELECT
  user_notification_audio_sample_id AS id,
  meta_account_user_id AS "userId",
  user_notification_audio_sample_url AS url,
  user_notification_audio_sample_object_key AS "objectKey",
  user_notification_audio_sample_file_size AS "fileSize",
  user_notification_audio_sample_file_type AS "fileType",
  user_notification_audio_sample_filename AS filename,
  user_notification_audio_sample_created_at AS "createdAt"
FROM user_notification_audio_sample
  NATURAL LEFT JOIN user_notification_audio_sample_embedding
WHERE user_notification_audio_sample_embedding.user_notification_audio_sample_id IS NULL
ORDER BY user_notification_audio_sample_created_at DESC
LIMIT ${limit || 100}
    `,
  )
}

module.exports.upsertNotificationAudioSampleEmbedding = async (sampleId, model, embedding) => {
  await pg.queryAsync(
    // language=PostgreSQL
    sql`-- Upsert audio sample embeddings
    INSERT
    INTO user_notification_audio_sample_embedding (
      user_notification_audio_sample_id,
      user_notification_audio_sample_embedding_type,
      user_notification_audio_sample_embedding
    )
    VALUES (${sampleId}, ${model}, ${embedding})
    ON CONFLICT (user_notification_audio_sample_id, user_notification_audio_sample_embedding_type) DO UPDATE
      SET user_notification_audio_sample_embedding = ${embedding}
        , user_notification_audio_sample_embedding_updated_at = NOW()
    `,
  )
}

module.exports.queryPreviewsWithoutFingerprint = async (limit, audio) => {
  return await pg.queryRowsAsync(
    // language=PostgreSQL
    sql`-- queryPreviewsWithoutFingerprint
SELECT
  store__track_preview_id AS "preview_id",
  store__track_preview_url AS url,
  -- The store's own track id (not store__track_id): what
  -- bandcamp.resolve_stream_url matches against the release page, same as
  -- queryNextTracksToAnalyse serves the embeddings worker.
  store__track_store_id AS "store_track_id",
  `.append(storedAudioUrl()).append(sql` AS "audio_url",
  -- Bandcamp stream URLs expire and aren't stored; the analyser resolves
  -- them from the release page.
  CASE WHEN store__track_preview_url IS NULL THEN
    (SELECT store__release_url
     FROM release__track rt
       JOIN store__release sr ON sr.release_id = rt.release_id
     WHERE rt.track_id = store__track.track_id
       AND sr.store_id = store.store_id
     LIMIT 1) END AS "release_url"
FROM store__track_preview p
  NATURAL JOIN store__track
  NATURAL JOIN store
  NATURAL LEFT JOIN store__track_preview_fingerprint_meta
WHERE store__track_preview_fingerprint_meta.store__track_preview_id IS NULL
  AND (store__track_preview_url IS NOT NULL OR store_name = 'Bandcamp')
  AND NOT store__track_preview_missing`)
      .append(storedOnlyCondition(audio))
      .append(sql`
ORDER BY store__track_preview_id DESC
LIMIT ${limit || 100}
    `),
  )
}

module.exports.upsertPreviewFingerprints = async (previewId, fingerprints) => {
  await BPromise.using(pg.getTransaction(), async (tx) => {
    await tx.queryAsync(
      // language=PostgreSQL
      sql`-- Delete existing fingerprints for this preview
      DELETE FROM store__track_preview_fingerprint
      WHERE store__track_preview_id = ${previewId}
      `,
    )

    if (fingerprints && fingerprints.length > 0) {
      const fingerprintValues = fingerprints.map((fp) => ({
        preview_id: previewId,
        hash: fp.hash || fp.hash_value || 0,
        position: fp.position || fp.time || 0.0,
        f1: fp.f1 || null,
      }))

      await tx.queryAsync(
        // language=PostgreSQL
        sql`-- Insert fingerprints
        INSERT INTO store__track_preview_fingerprint (
          store__track_preview_id,
          store__track_preview_fingerprint_hash,
          store__track_preview_fingerprint_position,
          store__track_preview_fingerprint_frequency_bin
        )
        SELECT
          rec.preview_id::INTEGER,
          rec.hash::BIGINT,
          rec.position::REAL,
          CASE WHEN rec.f1 IS NULL OR rec.f1 = 'null' THEN NULL ELSE rec.f1::SMALLINT END
        FROM json_to_recordset(${JSON.stringify(fingerprintValues)}::json) AS rec (preview_id TEXT, hash TEXT, position TEXT, f1 TEXT)
        `,
      )
    }

    // The meta row must be written even when extraction produced zero
    // fingerprints (e.g. a 3-second preview): queryPreviewsWithoutFingerprint
    // treats previews without a meta row as pending, so skipping it re-queues
    // the preview on every fetch, forever.
    const fingerprintCount = fingerprints ? fingerprints.length : 0
    await tx.queryAsync(
      // language=PostgreSQL
      sql`-- Upsert fingerprint metadata
      INSERT INTO store__track_preview_fingerprint_meta (
        store__track_preview_id,
        store__track_preview_fingerprint_count,
        store__track_preview_fingerprint_extracted_at
      )
      VALUES (${previewId}, ${fingerprintCount}, NOW())
      ON CONFLICT (store__track_preview_id) DO UPDATE
        SET store__track_preview_fingerprint_count = ${fingerprintCount}
          , store__track_preview_fingerprint_extracted_at = NOW()
      `,
    )
  })
}

module.exports.queryAudioSamplesWithoutFingerprint = async (limit) => {
  return await pg.queryRowsAsync(
    // language=PostgreSQL
    sql`-- queryAudioSamplesWithoutFingerprint
SELECT
  user_notification_audio_sample_id AS id,
  meta_account_user_id AS "userId",
  user_notification_audio_sample_url AS url,
  user_notification_audio_sample_object_key AS "objectKey",
  user_notification_audio_sample_file_size AS "fileSize",
  user_notification_audio_sample_file_type AS "fileType",
  user_notification_audio_sample_filename AS filename,
  user_notification_audio_sample_created_at AS "createdAt"
FROM user_notification_audio_sample
  NATURAL LEFT JOIN user_notification_audio_sample_fingerprint_meta
WHERE user_notification_audio_sample_fingerprint_meta.user_notification_audio_sample_id IS NULL
ORDER BY user_notification_audio_sample_created_at DESC
LIMIT ${limit || 100}
    `,
  )
}

module.exports.upsertAudioSampleFingerprints = async (sampleId, fingerprints) => {
  await BPromise.using(pg.getTransaction(), async (tx) => {
    await tx.queryAsync(
      // language=PostgreSQL
      sql`-- Delete existing fingerprints for this sample
      DELETE FROM user_notification_audio_sample_fingerprint
      WHERE user_notification_audio_sample_id = ${sampleId}
      `,
    )

    if (fingerprints && fingerprints.length > 0) {
      const fingerprintValues = fingerprints.map((fp) => ({
        sample_id: sampleId,
        hash: fp.hash || fp.hash_value || 0,
        position: fp.position || fp.time || 0.0,
        f1: fp.f1 || null,
      }))

      await tx.queryAsync(
        // language=PostgreSQL
        sql`-- Insert fingerprints
        INSERT INTO user_notification_audio_sample_fingerprint (
          user_notification_audio_sample_id,
          user_notification_audio_sample_fingerprint_hash,
          user_notification_audio_sample_fingerprint_position,
          user_notification_audio_sample_fingerprint_frequency_bin
        )
        SELECT
          rec.sample_id::INTEGER,
          rec.hash::BIGINT,
          rec.position::REAL,
          CASE WHEN rec.f1 IS NULL OR rec.f1 = 'null' THEN NULL ELSE rec.f1::SMALLINT END
        FROM json_to_recordset(${JSON.stringify(fingerprintValues)}::json) AS rec (sample_id TEXT, hash TEXT, position TEXT, f1 TEXT)
        `,
      )

      await tx.queryAsync(
        // language=PostgreSQL
        sql`-- Upsert fingerprint metadata
        INSERT INTO user_notification_audio_sample_fingerprint_meta (
          user_notification_audio_sample_id,
          user_notification_audio_sample_fingerprint_count,
          user_notification_audio_sample_fingerprint_extracted_at
        )
        VALUES (${sampleId}, ${fingerprints.length}, NOW())
        ON CONFLICT (user_notification_audio_sample_id) DO UPDATE
          SET user_notification_audio_sample_fingerprint_count = ${fingerprints.length}
            , user_notification_audio_sample_fingerprint_extracted_at = NOW()
        `,
      )
    }
  })
}

module.exports.getSuspectedDuplicates = async (type) => {
  if (type === 'artist') {
    return await pg.queryRowsAsync(sql`
      SELECT suspected_duplicate_artist_id AS id,
             a1.artist_id AS id1, a1.artist_name AS name1,
             a2.artist_id AS id2, a2.artist_name AS name2
      FROM suspected_duplicate_artist
      JOIN artist a1 ON artist_id_1 = a1.artist_id
      JOIN artist a2 ON artist_id_2 = a2.artist_id
      WHERE suspected_duplicate_artist_status = 'new'
    `)
  } else if (type === 'track') {
    return await pg.queryRowsAsync(sql`
      SELECT suspected_duplicate_track_id AS id,
             t1.track_id AS id1, t1.track_title AS title1, t1.track_version AS version1,
             t2.track_id AS id2, t2.track_title AS title2, t2.track_version AS version2,
             (SELECT JSON_AGG(JSON_BUILD_OBJECT('name', artist_name, 'role', track__artist_role))
              FROM track__artist NATURAL JOIN artist WHERE track_id = t1.track_id) AS artists1,
             (SELECT JSON_AGG(JSON_BUILD_OBJECT('name', artist_name, 'role', track__artist_role))
              FROM track__artist NATURAL JOIN artist WHERE track_id = t2.track_id) AS artists2
      FROM suspected_duplicate_track
      JOIN track t1 ON track_id_1 = t1.track_id
      JOIN track t2 ON track_id_2 = t2.track_id
      WHERE suspected_duplicate_track_status = 'new'
    `)
  } else if (type === 'release') {
    return await pg.queryRowsAsync(sql`
      SELECT suspected_duplicate_release_id AS id,
             r1.release_id AS id1, r1.release_name AS name1,
             r2.release_id AS id2, r2.release_name AS name2,
             (SELECT JSON_AGG(artist_name) FROM release__track NATURAL JOIN track__artist NATURAL JOIN artist WHERE release_id = r1.release_id) AS artists1,
             (SELECT JSON_AGG(artist_name) FROM release__track NATURAL JOIN track__artist NATURAL JOIN artist WHERE release_id = r2.release_id) AS artists2
      FROM suspected_duplicate_release
      JOIN release r1 ON release_id_1 = r1.release_id
      JOIN release r2 ON release_id_2 = r2.release_id
      WHERE suspected_duplicate_release_status = 'new'
    `)
  }
}

module.exports.mergeDuplicate = async (type, keptId, deletedId) => {
  const functionName = type === 'artist' ? 'merge_artists' : type === 'track' ? 'merge_tracks' : 'merge_releases'
  await pg.queryAsync(`SELECT ${functionName}($1, $2)`, [keptId, deletedId])

  const cacheTable = `suspected_duplicate_${type}`
  const id1 = `${type}_id_1`
  const id2 = `${type}_id_2`
  const status = `suspected_duplicate_${type}_status`

  await pg.queryAsync(`
    UPDATE ${cacheTable}
    SET ${status} = 'merged'
    WHERE (${id1} = $1 AND ${id2} = $2) OR (${id1} = $2 AND ${id2} = $1)
  `, [keptId, deletedId])
}

module.exports.ignoreDuplicate = async (type, id1, id2) => {
  const cacheTable = `suspected_duplicate_${type}`
  const col1 = `${type}_id_1`
  const col2 = `${type}_id_2`
  const status = `suspected_duplicate_${type}_status`

  await pg.queryAsync(`
    UPDATE ${cacheTable}
    SET ${status} = 'ignored'
    WHERE ${col1} = $1 AND ${col2} = $2
  `, [id1, id2])
}

module.exports.queryFingerprintDiagnostics = async (
  sampleId,
  previewId,
  { bucketSeconds = 0.5, maxPerSide = 10000 } = {},
) => {
  // Single round-trip: UNION ALL the two fingerprint sides with a discriminator.
  // Fetch (maxPerSide + 1) rows per side so we can detect truncation cleanly.
  const fetchLimit = maxPerSide + 1
  const rows = await pg.queryRowsAsync(
    // language=PostgreSQL
    sql`-- queryFingerprintDiagnostics
(SELECT 'sample' AS side, hash, position, f1
 FROM (
   SELECT
     user_notification_audio_sample_fingerprint_hash AS hash,
     user_notification_audio_sample_fingerprint_position AS position,
     user_notification_audio_sample_fingerprint_frequency_bin AS f1
   FROM user_notification_audio_sample_fingerprint
   WHERE user_notification_audio_sample_id = ${sampleId}
   LIMIT ${fetchLimit}
 ) s)
UNION ALL
(SELECT 'preview' AS side, hash, position, f1
 FROM (
   SELECT
     store__track_preview_fingerprint_hash AS hash,
     store__track_preview_fingerprint_position AS position,
     store__track_preview_fingerprint_frequency_bin AS f1
   FROM store__track_preview_fingerprint
   WHERE store__track_preview_id = ${previewId}
   LIMIT ${fetchLimit}
 ) p)
    `,
  )

  const rawSample = rows.filter((r) => r.side === 'sample')
  const rawPreview = rows.filter((r) => r.side === 'preview')
  const truncated = rawSample.length > maxPerSide || rawPreview.length > maxPerSide
  const sample = rawSample.slice(0, maxPerSide)
  const preview = rawPreview.slice(0, maxPerSide)

  // Stringify the BIGINT hash so Set equality is reliable regardless of
  // node-pg's int parsing config.
  const hashKey = (r) => String(r.hash)
  const hashF1Key = (r) => `${String(r.hash)}|${r.f1 === null ? '' : r.f1}`

  const sampleHashSet = new Set(sample.map(hashKey))
  const previewHashSet = new Set(preview.map(hashKey))
  const sampleHashF1Set = new Set(sample.map(hashF1Key))
  const previewHashF1Set = new Set(preview.map(hashF1Key))

  let intersectionHashCount = 0
  for (const h of sampleHashSet) if (previewHashSet.has(h)) intersectionHashCount++
  let intersectionHashWithF1Count = 0
  for (const k of sampleHashF1Set) if (previewHashF1Set.has(k)) intersectionHashWithF1Count++

  const unionSize = sampleHashSet.size + previewHashSet.size - intersectionHashCount
  const jaccard = unionSize > 0 ? intersectionHashCount / unionSize : 0
  const containmentAgainstSample =
    sampleHashSet.size > 0 ? intersectionHashCount / sampleHashSet.size : 0
  const containmentAgainstPreview =
    previewHashSet.size > 0 ? intersectionHashCount / previewHashSet.size : 0

  // Δt = position_preview − position_sample, bucketed. Cartesian product
  // per shared hash is fine because Panako hashes are sparse per file
  // (typically one position per hash).
  const sampleByHash = new Map()
  for (const r of sample) {
    const k = hashKey(r)
    if (!sampleByHash.has(k)) sampleByHash.set(k, [])
    sampleByHash.get(k).push(r.position)
  }
  const previewByHash = new Map()
  for (const r of preview) {
    const k = hashKey(r)
    if (!previewByHash.has(k)) previewByHash.set(k, [])
    previewByHash.get(k).push(r.position)
  }

  const buckets = new Map()
  for (const [k, sampPositions] of sampleByHash) {
    const prevPositions = previewByHash.get(k)
    if (!prevPositions) continue
    for (const sp of sampPositions) {
      for (const pp of prevPositions) {
        const delta = pp - sp
        // Round-then-multiply, then trim float noise on the label.
        const bucketRaw = Math.round(delta / bucketSeconds) * bucketSeconds
        const bucket = Math.round(bucketRaw * 1e6) / 1e6
        buckets.set(bucket, (buckets.get(bucket) || 0) + 1)
      }
    }
  }
  const topOffsetBuckets = [...buckets.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([deltaTSeconds, count]) => ({ deltaTSeconds, count }))

  const currentScorerWouldReturn =
    sampleHashSet.size > 0 ? intersectionHashCount / sampleHashSet.size : 0

  return {
    truncated,
    sampleHashCount: sampleHashSet.size,
    previewHashCount: previewHashSet.size,
    intersectionHashCount,
    intersectionHashWithF1Count,
    jaccard,
    containmentAgainstSample,
    containmentAgainstPreview,
    topOffsetBuckets,
    currentScorerWouldReturn,
  }
}

module.exports.findExactMatchForSample = async (
  sampleId,
  threshold,
  { log = logger, bucketSeconds, peakBucketMin, maxTempoDeviation } = {},
) => {
  // Stage 1 threshold: explicit arg > SAMPLE_MATCH_DEFAULT_THRESHOLD env >
  // throw. The throw is intentional — silent reliance on the old in-source
  // 0.5 default is what we're trying to fix.
  const effectiveThreshold = threshold ?? config.sampleMatchDefaultThreshold
  if (effectiveThreshold === undefined || effectiveThreshold === null) {
    throw new Error(
      'SAMPLE_MATCH_DEFAULT_THRESHOLD must be set in env or an explicit threshold passed to findExactMatchForSample',
    )
  }
  // 0.5 s absorbs the clock drift and block quantisation of acoustic
  // recordings; 0.05 s splits a true peak across neighbouring buckets
  // (validated against production pairs, 2026-10-11: serious_sound_rec's
  // correct-preview peak goes 8 → 29 at 0.5 s while the noise floor stays ≤ 4).
  const effectiveBucketSeconds = bucketSeconds ?? config.sampleMatchBucketSeconds ?? 0.5
  // Floor 3 drops the score-1/2 junk rows that otherwise fill the match
  // table, while keeping the weakest known-genuine pair (mantra_rec ↔
  // mantra_preview, peak 4 at 0.5 s buckets).
  const effectivePeakBucketMin = peakBucketMin ?? config.sampleMatchPeakBucketMin ?? 3
  // ±8 % covers the pitch range DJs use; 0 restores the slope-1 scorer.
  const effectiveMaxTempoDeviation = maxTempoDeviation ?? config.sampleMatchMaxTempoDeviation ?? 0.08

  const startedAt = Date.now()
  const { rows, sampleHashCount, tempoFactorCount } = await matchFingerprints(
    { sampleId },
    {
      threshold: effectiveThreshold,
      bucketSeconds: effectiveBucketSeconds,
      peakBucketMin: effectivePeakBucketMin,
      maxTempoDeviation: effectiveMaxTempoDeviation,
    },
  )

  // Single summary log per call — the diagnostics-test contract requires
  // exactly one info log, including for the zero-row case, with the
  // sample hash count visible. The extra Stage-1 / Stage-2 fields surface
  // the scoring path to operators.
  log.info('findExactMatchForSample', {
    sampleId,
    threshold: effectiveThreshold,
    bucketSeconds: effectiveBucketSeconds,
    peakBucketMin: effectivePeakBucketMin,
    maxTempoDeviation: effectiveMaxTempoDeviation,
    tempoFactorCount,
    durationMs: Date.now() - startedAt,
    sampleHashCount,
    candidateRowCount: rows.length,
    topScore: rows[0]?.match_score ?? null,
    topPreviewId: rows[0]?.store__track_preview_id ?? null,
    topMatchingHashes: rows[0]?.matching_hashes ?? null,
    topStage1Ratio: rows[0]?.stage1_ratio ?? null,
    topPeakDeltaTSeconds: rows[0]?.peak_delta_t_seconds ?? null,
    topPeakTempoFactor: rows[0]?.peak_tempo_factor ?? null,
  })

  return rows
}

// List every audio sample that has a fingerprint extracted. Used by the
// analyser's interleaved scoring pass to iterate samples for re-matching
// after a chunk of new preview fingerprints has landed.
module.exports.queryAudioSamplesWithFingerprint = async () => {
  return pg.queryRowsAsync(
    // language=PostgreSQL
    sql`-- queryAudioSamplesWithFingerprint
SELECT
  user_notification_audio_sample_id AS id,
  user_notification_audio_sample_filename AS filename,
  user_notification_audio_sample_fingerprint_count AS fingerprint_count
FROM user_notification_audio_sample
  NATURAL JOIN user_notification_audio_sample_fingerprint_meta
ORDER BY user_notification_audio_sample_id
    `,
  )
}

// Bring the sample's persisted matches in line with the given rows in one
// transaction: rows no longer in the result set are deleted, existing
// (sample, preview) pairs are updated in place and new pairs are inserted.
// Updating in place keeps matched_at and notified_at, so notifySampleMatches
// only emails about pairs that are genuinely new. Each newly inserted pair also
// gets an unread notification event for the sample's owner; deleted pairs take
// their events with them through the foreign key.
module.exports.persistSampleMatches = async (sampleId, matches, threshold, bucketSeconds) => {
  const values = (matches || []).map((m) => ({
    sample_id: sampleId,
    preview_id: m.store__track_preview_id,
    score: m.match_score,
    offset_seconds: m.peak_offset_seconds ?? null,
    tempo_factor: m.peak_tempo_factor ?? null,
  }))
  const previewIds = values.map((v) => String(v.preview_id))

  await BPromise.using(pg.getTransaction(), async (tx) => {
    await tx.queryAsync(
      // language=PostgreSQL
      sql`-- persistSampleMatches: remove stale
DELETE FROM user_notification_audio_sample_match
WHERE user_notification_audio_sample_id = ${sampleId}
  AND store__track_preview_id <> ALL (${previewIds}::BIGINT[])
      `,
    )

    if (values.length === 0) return

    await tx.queryAsync(
      // language=PostgreSQL
      sql`-- persistSampleMatches: upsert
WITH upserted AS (
  INSERT INTO user_notification_audio_sample_match (
    user_notification_audio_sample_id,
    store__track_preview_id,
    user_notification_audio_sample_match_score,
    user_notification_audio_sample_match_threshold,
    user_notification_audio_sample_match_bucket_seconds,
    user_notification_audio_sample_match_offset_seconds,
    user_notification_audio_sample_match_tempo_factor
  )
  SELECT
    rec.sample_id::BIGINT,
    rec.preview_id::BIGINT,
    rec.score::INTEGER,
    ${threshold}::FLOAT,
    ${bucketSeconds}::FLOAT,
    rec.offset_seconds::DOUBLE PRECISION,
    rec.tempo_factor::DOUBLE PRECISION
  FROM json_to_recordset(${JSON.stringify(values)}::json) AS rec (
    sample_id TEXT, preview_id TEXT, score TEXT, offset_seconds TEXT, tempo_factor TEXT
  )
  ON CONFLICT (user_notification_audio_sample_id, store__track_preview_id) DO UPDATE
  SET user_notification_audio_sample_match_score          = EXCLUDED.user_notification_audio_sample_match_score,
      user_notification_audio_sample_match_threshold      = EXCLUDED.user_notification_audio_sample_match_threshold,
      user_notification_audio_sample_match_bucket_seconds = EXCLUDED.user_notification_audio_sample_match_bucket_seconds,
      user_notification_audio_sample_match_offset_seconds = EXCLUDED.user_notification_audio_sample_match_offset_seconds,
      user_notification_audio_sample_match_tempo_factor   = EXCLUDED.user_notification_audio_sample_match_tempo_factor
  -- xmax is 0 only on rows this statement inserted, not on rows it updated.
  RETURNING user_notification_audio_sample_id, store__track_preview_id, (xmax = 0) AS inserted
)
INSERT INTO user_notification_event (
  meta_account_user_id, track_id, user_notification_audio_sample_id, store__track_preview_id
)
SELECT meta_account_user_id, track_id, user_notification_audio_sample_id, store__track_preview_id
FROM upserted
  NATURAL JOIN user_notification_audio_sample
  NATURAL JOIN store__track_preview
  NATURAL JOIN store__track
WHERE inserted
ON CONFLICT DO NOTHING
      `,
    )
  })
}

const MISLABELED_ENTITY_TYPES = ['artist', 'label']

// Read the cached, page-confirmed mislabeled entities for the admin UI. Counts
// are fetched in a second pass so the cache stays free of aggregates that go
// stale as tracks are reassigned.
module.exports.getMislabeledEntities = async (type) => {
  if (!MISLABELED_ENTITY_TYPES.includes(type)) throw new Error(`Unsupported entity type: ${type}`)

  const cached = await getCachedMislabeled(type)
  if (cached.length === 0) return []

  const ids = cached.map((r) => r.id)
  if (type === 'artist') {
    const counts = await pg.queryRowsAsync(sql`-- getMislabeledEntities artist counts
      SELECT ta.artist_id                 AS id
           , COUNT(DISTINCT ta.track_id)   AS "trackCount"
           , COUNT(DISTINCT rt.release_id) AS "releaseCount"
      FROM
        track__artist ta
        LEFT JOIN release__track rt ON rt.track_id = ta.track_id
      WHERE ta.artist_id = ANY (${ids})
      GROUP BY ta.artist_id`)
    return mergeCounts(cached, counts)
  }

  const counts = await pg.queryRowsAsync(sql`-- getMislabeledEntities label counts
    SELECT tl.label_id              AS id
         , COUNT(DISTINCT tl.track_id) AS "trackCount"
    FROM track__label tl
    WHERE tl.label_id = ANY (${ids})
    GROUP BY tl.label_id`)
  return mergeCounts(cached, counts)
}

module.exports.ignoreMislabeledEntity = async (type, id) => {
  if (!MISLABELED_ENTITY_TYPES.includes(type)) throw new Error(`Unsupported entity type: ${type}`)
  await ignoreCachedMislabeled(type, parseInt(id, 10))
}

// Queue a label (typically just converted from a mislabeled artist) for a
// background re-fetch of its Bandcamp releases so each track is re-attributed
// to its real artists instead of the label name.
module.exports.refetchBandcampLabelArtists = async (id) => {
  const parsedId = parseInt(id, 10)
  if (Number.isNaN(parsedId)) throw new Error('Invalid id')
  await enqueueLabelArtistRefetch(parsedId)
}

// Queue an artist for a background re-fetch of its Bandcamp releases so tracks
// mis-attributed by the title-prefix heuristic are re-credited to the artist.
module.exports.refetchBandcampArtistTracks = async (id) => {
  const parsedId = parseInt(id, 10)
  if (Number.isNaN(parsedId)) throw new Error('Invalid id')
  await enqueueArtistTrackRefetch(parsedId)
}

// Repair one mismatched Bandcamp subdomain mapping. These mismatches are
// label subdomains whose releases were collapsed onto a single artist named
// after the label, so the repair treats the subdomain as a label: convert the
// erroneously-created artist into a label of the same name (moving its tracks,
// followers and ignores onto the label and retiring the artist), then queue a
// background re-fetch that re-attributes each release's tracks to their real
// per-track artists. Clearing the flag is handled by the conversion (the
// store__artist row, and the mismatch via ON DELETE CASCADE, are removed) with
// an explicit fallback for the case where the artist is kept.
const fixStoreArtistMismatch = async (storeArtist) => {
  logger.info(`Fixing Bandcamp artist/label mismatch for store artist ${storeArtist.storeArtistId}`, {
    operation: 'fixStoreArtistMismatch',
    storeArtistId: storeArtist.storeArtistId,
    artistId: storeArtist.artistId,
    currentName: storeArtist.currentName,
    subdomain: storeArtist.subdomain,
    url: storeArtist.url,
  })
  const { labelId, deleted } = await convertArtistToLabel(storeArtist.artistId)
  await enqueueLabelArtistRefetch(labelId)
  await clearArtistNameMismatch(storeArtist.storeArtistId)
  logger.info(
    `Fixed Bandcamp artist/label mismatch for store artist ${storeArtist.storeArtistId}: ` +
      `converted artist ${storeArtist.artistId} ("${storeArtist.currentName}") to label ${labelId} ` +
      `(artist ${deleted ? 'deleted' : 'kept'}); queued label re-fetch to re-attribute tracks`,
    {
      operation: 'fixStoreArtistMismatch',
      storeArtistId: storeArtist.storeArtistId,
      artistId: storeArtist.artistId,
      labelId,
      deleted,
      labelRefetchQueued: true,
    },
  )
  return { storeArtistId: storeArtist.storeArtistId, fixed: true, labelId, name: storeArtist.currentName, deleted }
}

module.exports.getArtistNameMismatches = async () => getArtistNameMismatches()

module.exports.ignoreArtistNameMismatch = async (storeArtistId) => {
  const parsed = parseInt(storeArtistId, 10)
  if (Number.isNaN(parsed)) throw new Error('Invalid id')
  await ignoreArtistNameMismatch(parsed)
}

module.exports.fixArtistNameMismatch = async (storeArtistId) => {
  const parsed = parseInt(storeArtistId, 10)
  if (Number.isNaN(parsed)) throw new Error('Invalid id')
  const storeArtist = await getStoreArtistById(parsed)
  if (!storeArtist) throw new Error(`Bandcamp store artist ${parsed} not found`)
  return fixStoreArtistMismatch(storeArtist)
}

module.exports.fixBandcampArtistPageByUrl = async (url) => {
  if (!url || !/^https?:\/\//.test(url)) throw new Error('A Bandcamp page URL is required')
  const storeArtist = await getStoreArtistByUrl(url)
  if (!storeArtist) throw new Error(`No Bandcamp artist mapping found for ${url}`)
  return fixStoreArtistMismatch(storeArtist)
}

// Fix every mismatched Bandcamp subdomain held by a (wrongly credited) artist.
module.exports.fixArtistBandcampMismatches = async (id) => {
  const parsedId = parseInt(id, 10)
  if (Number.isNaN(parsedId)) throw new Error('Invalid id')
  const rows = await getBandcampStoreArtistsForArtist(parsedId)
  const results = []
  for (const sa of rows) {
    const subdomain = sa.subdomain || getSubdomain(sa.url)
    if (!subdomain) continue
    if (nameSubdomainSimilarity(sa.currentName, subdomain) < nameSubdomainSimilarityThreshold) {
      // The first conversion moves all of the artist's tracks and may retire
      // the artist, so a later subdomain of the same artist can no longer be
      // converted; record the failure instead of aborting the whole request.
      try {
        results.push(await fixStoreArtistMismatch(sa))
      } catch (e) {
        logger.warn(`Could not fix Bandcamp mismatch for store artist ${sa.storeArtistId}: ${e.message}`)
        results.push({ storeArtistId: sa.storeArtistId, fixed: false, reason: e.message })
      }
    }
  }
  return { checked: rows.length, fixed: results.filter((r) => r.fixed).length, results }
}

module.exports.flagMislabeledEntity = async (type, id) => {
  if (!MISLABELED_ENTITY_TYPES.includes(type)) throw new Error(`Unsupported entity type: ${type}`)
  const parsedId = parseInt(id, 10)
  if (Number.isNaN(parsedId)) throw new Error('Invalid id')
  await flagMislabeledById(type, parsedId)
}

// Re-label a Bandcamp artist that is actually a label: find/create the label
// (by name, linking the artist's Bandcamp store URL), move every track credited
// to the artist onto the label, drop the artist's bogus credit (leaving any
// other artist credits intact), refresh those tracks' cached details so search
// reflects the new label, migrate the artist's followers and ignores onto the
// label, then retire the now-empty artist and clear its mislabeled flag.
// Returns the new label id and whether the artist was deleted.
const convertArtistToLabel = async (id) => {
  const parsedId = parseInt(id, 10)
  if (Number.isNaN(parsedId)) throw new Error('Invalid id')

  return BPromise.using(pg.getTransaction(), async (tx) => {
    const [artist] = await tx.queryRowsAsync(sql`-- convertArtistToLabel load artist
      SELECT a.artist_name             AS name
           , sa.store__artist_store_id AS "storeId"
           , sa.store__artist_url      AS url
      FROM
        artist a
        LEFT JOIN store__artist sa ON sa.artist_id = a.artist_id
          AND sa.store_id = (SELECT store_id FROM store WHERE store_url = ${BANDCAMP_STORE_URL})
      WHERE a.artist_id = ${parsedId}`)
    if (!artist) throw new Error(`Artist ${parsedId} not found`)

    const [labelByName] = await tx.queryRowsAsync(sql`-- convertArtistToLabel label exists?
      SELECT label_id AS id FROM label WHERE LOWER(label_name) = LOWER(${artist.name})`)

    let labelId
    let storeLabelId = null
    if (artist.url && artist.storeId) {
      ;({ labelId, storeLabelId } = await ensureLabelExists(
        tx,
        BANDCAMP_STORE_URL,
        { id: artist.storeId, url: artist.url, name: artist.name },
        null,
      ))
    } else {
      labelId =
        labelByName?.id ??
        (
          await tx.queryRowsAsync(sql`-- convertArtistToLabel create label
            INSERT INTO label (label_name) VALUES (${artist.name}) RETURNING label_id AS id`)
        )[0].id
    }

    // Capture every entity touched (before-images of what we delete/clear, and
    // exactly what we add via RETURNING) so the whole conversion can be audited
    // and, if necessary, reverted from this single log entry.
    const audit = {
      operation: 'convertArtistToLabel',
      artistId: parsedId,
      artistName: artist.name,
      label: { id: labelId, created: !labelByName, storeLabelId },
      deleted: false,
    }
    const logAudit = () =>
      logger.info(
        `convertArtistToLabel: artist ${parsedId} ("${artist.name}") -> label ${labelId}` +
          (audit.deleted ? ' (artist deleted)' : ' (artist kept)'),
        audit,
      )

    audit.storeArtistRows = await tx.queryRowsAsync(sql`-- convertArtistToLabel store__artist before
      SELECT store__artist_id       AS "storeArtistId"
           , store_id               AS "storeId"
           , store__artist_store_id AS "storeArtistStoreId"
           , store__artist_url      AS url
           , store__artist_source   AS source
      FROM store__artist WHERE artist_id = ${parsedId}`)

    audit.trackArtistCreditsRemoved = await tx.queryRowsAsync(sql`-- convertArtistToLabel credits before
      SELECT track_id AS "trackId", track__artist_role AS role
      FROM track__artist WHERE artist_id = ${parsedId}`)
    const movedTrackIds = [...new Set(audit.trackArtistCreditsRemoved.map((c) => c.trackId))]

    const [mislabeledFlag] = await tx.queryRowsAsync(sql`-- convertArtistToLabel flag before
      SELECT bandcamp_mislabeled_artist_url    AS url
           , bandcamp_mislabeled_artist_reason AS reason
           , bandcamp_mislabeled_artist_status AS status
      FROM bandcamp_mislabeled_artist WHERE artist_id = ${parsedId}`)
    audit.mislabeledFlagRemoved = mislabeledFlag || null

    const labelCreditsAdded = await tx.queryRowsAsync(sql`-- convertArtistToLabel add label credits
      INSERT INTO track__label (track_id, label_id)
      SELECT ta.track_id, ${labelId}
      FROM track__artist ta
      WHERE ta.artist_id = ${parsedId}
      ON CONFLICT ON CONSTRAINT track__label_track_id_label_id_key DO NOTHING
      RETURNING track_id AS "trackId"`)
    audit.labelCreditsAddedTrackIds = labelCreditsAdded.map((r) => r.trackId)

    await tx.queryAsync(sql`-- convertArtistToLabel drop artist credits
      DELETE FROM track__artist WHERE artist_id = ${parsedId}`)

    await tx.queryAsync(sql`-- convertArtistToLabel clear flag
      DELETE FROM bandcamp_mislabeled_artist WHERE artist_id = ${parsedId}`)

    await tx.queryAsync(sql`-- convertArtistToLabel clear artist url
      UPDATE store__artist
      SET store__artist_url = NULL, store__artist_store_id = NULL
      WHERE artist_id = ${parsedId}
        AND store_id = (SELECT store_id FROM store WHERE store_url = ${BANDCAMP_STORE_URL})`)

    await refreshTrackDetails(tx, movedTrackIds)
    audit.trackDetailsRefreshed = movedTrackIds

    // Carry the artist's followers over to the label. Each follower of any of
    // the artist's store watches becomes a follower of the label's Bandcamp
    // watch (created on demand). The artist watch rows are dropped with the
    // artist below via ON DELETE CASCADE.
    const [{ followerCount }] = await tx.queryRowsAsync(sql`-- convertArtistToLabel follower count
      SELECT COUNT(DISTINCT sawu.meta_account_user_id)::int AS "followerCount"
      FROM
        store__artist_watch__user sawu
        JOIN store__artist_watch saw ON saw.store__artist_watch_id = sawu.store__artist_watch_id
        JOIN store__artist sa ON sa.store__artist_id = saw.store__artist_id
      WHERE sa.artist_id = ${parsedId}`)
    audit.followers = { count: followerCount, migrated: false, labelWatchId: null, userIds: [] }

    let followsMigrated = false
    if (followerCount > 0 && storeLabelId) {
      await tx.queryAsync(sql`-- convertArtistToLabel ensure label watch
        INSERT INTO store__label_watch (store__label_id) VALUES (${storeLabelId})
        ON CONFLICT (store__label_id) DO NOTHING`)
      const [{ labelWatchId }] = await tx.queryRowsAsync(sql`-- convertArtistToLabel label watch id
        SELECT store__label_watch_id AS "labelWatchId"
        FROM store__label_watch WHERE store__label_id = ${storeLabelId}`)
      const migratedFollowers = await tx.queryRowsAsync(sql`-- convertArtistToLabel migrate followers
        INSERT INTO store__label_watch__user (store__label_watch_id, meta_account_user_id)
        SELECT ${labelWatchId}, sawu.meta_account_user_id
        FROM
          store__artist_watch__user sawu
          JOIN store__artist_watch saw ON saw.store__artist_watch_id = sawu.store__artist_watch_id
          JOIN store__artist sa ON sa.store__artist_id = saw.store__artist_id
        WHERE sa.artist_id = ${parsedId}
        ON CONFLICT (store__label_watch_id, meta_account_user_id) DO NOTHING
        RETURNING meta_account_user_id AS "userId"`)
      audit.followers = {
        count: followerCount,
        migrated: true,
        labelWatchId,
        userIds: migratedFollowers.map((r) => r.userId),
      }
      followsMigrated = true
    }

    // Retire the artist once it has nothing left: all tracks were re-credited
    // above, so the only thing that can keep it alive is followers we could not
    // move (no Bandcamp label store presence to attach the watch to).
    if (followerCount > 0 && !followsMigrated) {
      logAudit()
      return { labelId, deleted: false }
    }

    // Preserve each user's intent: someone who ignored this artist (entirely,
    // or only on a given label) should keep ignoring it now that it has become
    // a label, so migrate those rows into full-label ignores before dropping
    // the artist-scoped ones.
    audit.artistIgnoresRemoved = (
      await tx.queryRowsAsync(sql`-- convertArtistToLabel artist ignores before
        SELECT meta_account_user_id AS "userId" FROM user__artist_ignore WHERE artist_id = ${parsedId}`)
    ).map((r) => r.userId)
    audit.artistLabelIgnoresRemoved = await tx.queryRowsAsync(sql`-- convertArtistToLabel artist-label ignores before
      SELECT meta_account_user_id AS "userId", label_id AS "labelId"
      FROM user__artist__label_ignore WHERE artist_id = ${parsedId}`)

    const labelIgnoresFromArtist = await tx.queryRowsAsync(sql`-- convertArtistToLabel migrate full-artist ignores
      INSERT INTO user__label_ignore (label_id, meta_account_user_id)
      SELECT ${labelId}, meta_account_user_id
      FROM user__artist_ignore
      WHERE artist_id = ${parsedId}
      ON CONFLICT (label_id, meta_account_user_id) DO NOTHING
      RETURNING meta_account_user_id AS "userId"`)
    const labelIgnoresFromArtistLabel = await tx.queryRowsAsync(sql`-- convertArtistToLabel migrate artist-on-label ignores
      INSERT INTO user__label_ignore (label_id, meta_account_user_id)
      SELECT ${labelId}, meta_account_user_id
      FROM user__artist__label_ignore
      WHERE artist_id = ${parsedId}
      ON CONFLICT (label_id, meta_account_user_id) DO NOTHING
      RETURNING meta_account_user_id AS "userId"`)
    audit.labelIgnoresAdded = {
      fromArtistIgnore: labelIgnoresFromArtist.map((r) => r.userId),
      fromArtistLabelIgnore: labelIgnoresFromArtistLabel.map((r) => r.userId),
    }

    await tx.queryAsync(sql`DELETE FROM user__artist_ignore WHERE artist_id = ${parsedId}`)
    await tx.queryAsync(sql`DELETE FROM user__artist__label_ignore WHERE artist_id = ${parsedId}`)

    audit.artistGenresRemoved = (
      await tx.queryRowsAsync(sql`-- convertArtistToLabel artist genres before
        SELECT genre_id AS "genreId" FROM artist__genre WHERE artist_id = ${parsedId}`)
    ).map((r) => r.genreId)

    await tx.queryAsync(sql`DELETE FROM artist__genre WHERE artist_id = ${parsedId}`)
    await tx.queryAsync(sql`DELETE FROM store__artist WHERE artist_id = ${parsedId}`)
    await tx.queryAsync(sql`DELETE FROM artist WHERE artist_id = ${parsedId}`)
    audit.deleted = true
    logAudit()
    return { labelId, deleted: true }
  })
}

module.exports.convertArtistToLabel = convertArtistToLabel

// The conversion removes the artist's track credits, so the label re-fetch that
// re-credits the tracks to their real artists is always queued with it.
// Otherwise tracks whose only artist was converted stay without artists, and
// the track lists hide them.
module.exports.convertArtistToLabelAndQueueRefetch = async (id) => {
  const result = await convertArtistToLabel(id)
  await enqueueLabelArtistRefetch(result.labelId)
  return { ...result, labelRefetchQueued: true }
}

const mergeCounts = (flagged, counts) => {
  const byId = new Map(counts.map((c) => [c.id, c]))
  return flagged.map((row) => ({
    ...row,
    trackCount: Number(byId.get(row.id)?.trackCount || 0),
    releaseCount: Number(byId.get(row.id)?.releaseCount || 0),
  }))
}

// Tracks currently attributed to a mislabeled artist/label, with their full
// artist credits so an admin can see what each track should really be.
module.exports.getMislabeledEntityTracks = async (type, id) => {
  if (!MISLABELED_ENTITY_TYPES.includes(type)) throw new Error(`Unsupported entity type: ${type}`)
  const parsedId = parseInt(id, 10)
  if (Number.isNaN(parsedId)) throw new Error('Invalid id')

  const artists = sql`(SELECT JSON_AGG(JSON_BUILD_OBJECT('name', artist_name, 'role', track__artist_role))
                       FROM track__artist NATURAL JOIN artist WHERE track_id = t.track_id) AS artists`

  if (type === 'artist') {
    return pg.queryRowsAsync(
      sql`-- getMislabeledEntityTracks artist
      SELECT DISTINCT ON (t.track_id)
             t.track_id            AS id
           , t.track_title         AS title
           , t.track_version       AS version
           , ta.track__artist_role AS role
           , r.release_id          AS "releaseId"
           , r.release_name        AS "releaseName"
           , sr.store__release_url AS "releaseUrl"
           , st.store__track_url   AS "trackUrl"
           , `
        .append(artists)
        .append(sql`
      FROM
        track__artist ta
        JOIN track t ON t.track_id = ta.track_id
        LEFT JOIN release__track rt ON rt.track_id = t.track_id
        LEFT JOIN release r ON r.release_id = rt.release_id
        LEFT JOIN store s ON s.store_url = ${BANDCAMP_STORE_URL}
        LEFT JOIN store__release sr ON sr.release_id = r.release_id AND sr.store_id = s.store_id
        LEFT JOIN store__track st ON st.track_id = t.track_id AND st.store_id = s.store_id
      WHERE ta.artist_id = ${parsedId}
      ORDER BY t.track_id, r.release_name`),
    )
  }

  return pg.queryRowsAsync(
    sql`-- getMislabeledEntityTracks label
    SELECT DISTINCT ON (t.track_id)
           t.track_id     AS id
         , t.track_title  AS title
         , t.track_version AS version
         , NULL           AS role
         , r.release_id   AS "releaseId"
         , r.release_name AS "releaseName"
         , sr.store__release_url AS "releaseUrl"
         , st.store__track_url   AS "trackUrl"
         , `
      .append(artists)
      .append(sql`
    FROM
      track__label tl
      JOIN track t ON t.track_id = tl.track_id
      LEFT JOIN release__track rt ON rt.track_id = t.track_id
      LEFT JOIN release r ON r.release_id = rt.release_id
      LEFT JOIN store s ON s.store_url = ${BANDCAMP_STORE_URL}
      LEFT JOIN store__release sr ON sr.release_id = r.release_id AND sr.store_id = s.store_id
      LEFT JOIN store__track st ON st.track_id = t.track_id AND st.store_id = s.store_id
    WHERE tl.label_id = ${parsedId}
    ORDER BY t.track_id, r.release_name`),
  )
}

// Move one track's link from a mislabeled source entity to one or more correct
// targets. `targets` is an array of { targetType, targetId, targetName }; each
// target may be a different type from the source (e.g. a label-as-artist track
// moved onto a label). We add every target link and then drop the single source
// link, all in one transaction. Passing several artist targets re-credits the
// track to a collaboration instead of moving it to a single artist.
module.exports.reassignTrack = async ({ sourceType, sourceId, targets, trackId, role }) => {
  if (!MISLABELED_ENTITY_TYPES.includes(sourceType)) throw new Error('Invalid entity type')
  if (!Array.isArray(targets) || targets.length === 0) throw new Error('Pick at least one target')
  if (targets.some(({ targetType }) => !MISLABELED_ENTITY_TYPES.includes(targetType))) {
    throw new Error('Invalid entity type')
  }
  const src = parseInt(sourceId, 10)
  const track = parseInt(trackId, 10)
  if ([src, track].some((n) => Number.isNaN(n))) throw new Error('Invalid id')

  const added = []
  await BPromise.using(pg.getTransaction(), async (tx) => {
    for (const { targetType, targetId, targetName } of targets) {
      const hasTargetId = targetId != null && targetId !== ''
      if (targetType === 'label' && !hasTargetId) throw new Error('Pick an existing label to reassign to')

      const targetRole = targetType === 'artist' ? role || 'author' : null
      const tgt =
        targetType === 'artist'
          ? await resolveTargetArtistId(tx, hasTargetId ? { artistId: targetId } : { name: targetName })
          : parseInt(targetId, 10)
      if (Number.isNaN(tgt)) throw new Error('Invalid id')
      if (sourceType === targetType && src === tgt) throw new Error('Source and target are the same entity')

      if (targetType === 'artist') {
        await tx.queryAsync(sql`-- reassignTrack add artist
          INSERT INTO track__artist (track_id, artist_id, track__artist_role)
          VALUES (${track}, ${tgt}, ${targetRole})
          ON CONFLICT ON CONSTRAINT track__artist_track_id_artist_id_track__artist_role_key DO NOTHING`)
      } else {
        await tx.queryAsync(sql`-- reassignTrack add label
          INSERT INTO track__label (track_id, label_id)
          VALUES (${track}, ${tgt})
          ON CONFLICT ON CONSTRAINT track__label_track_id_label_id_key DO NOTHING`)
      }
      added.push({ type: targetType, id: tgt, role: targetRole })
    }

    if (sourceType === 'artist') {
      if (role) {
        await tx.queryAsync(sql`-- reassignTrack remove artist (role)
          DELETE FROM track__artist WHERE track_id = ${track} AND artist_id = ${src} AND track__artist_role = ${role}`)
      } else {
        await tx.queryAsync(sql`-- reassignTrack remove artist
          DELETE FROM track__artist WHERE track_id = ${track} AND artist_id = ${src}`)
      }
    } else {
      await tx.queryAsync(sql`-- reassignTrack remove label
        DELETE FROM track__label WHERE track_id = ${track} AND label_id = ${src}`)
    }

    // Rebuild the cached track_details JSON so search reflects the new credits
    // instead of the old ones.
    await refreshTrackDetails(tx, [track])
  })

  // Revert by removing each added link from track ${track} and re-adding the
  // {sourceType sourceId} link (role ${role || 'n/a'}).
  logger.info(`reassignTrack: track ${track} ${sourceType} ${src} -> ${added.map((a) => `${a.type} ${a.id}`).join(', ')}`, {
    operation: 'reassignTrack',
    trackId: track,
    added,
    removed: { type: sourceType, id: src, role: sourceType === 'artist' ? role || null : null },
  })
}

// Reassign every track of one release that is currently credited to a mislabeled
// source entity onto the correct target, in a single transaction. Used from the
// inspect view to re-attribute a whole release at once (e.g. a compilation whose
// tracks were all collapsed onto the label name). Each track keeps its own role.
module.exports.reassignReleaseTracks = async ({ sourceType, sourceId, targetType, targetId, targetName, releaseId }) => {
  if (!MISLABELED_ENTITY_TYPES.includes(sourceType) || !MISLABELED_ENTITY_TYPES.includes(targetType)) {
    throw new Error('Invalid entity type')
  }
  const src = parseInt(sourceId, 10)
  const rel = parseInt(releaseId, 10)
  if ([src, rel].some((n) => Number.isNaN(n))) throw new Error('Invalid id')
  const hasTargetId = targetId != null && targetId !== ''
  if (targetType === 'label' && !hasTargetId) throw new Error('Pick an existing label to reassign to')

  let reassigned = 0
  let tgt
  const reassignedTrackIds = []
  await BPromise.using(pg.getTransaction(), async (tx) => {
    tgt =
      targetType === 'artist'
        ? await resolveTargetArtistId(tx, hasTargetId ? { artistId: targetId } : { name: targetName })
        : parseInt(targetId, 10)
    if (Number.isNaN(tgt)) throw new Error('Invalid id')
    if (sourceType === targetType && src === tgt) throw new Error('Source and target are the same entity')

    const tracks =
      sourceType === 'artist'
        ? await tx.queryRowsAsync(sql`-- reassignReleaseTracks find artist tracks
            SELECT ta.track_id AS "trackId", ta.track__artist_role AS role
            FROM release__track rt
              JOIN track__artist ta ON ta.track_id = rt.track_id
            WHERE rt.release_id = ${rel} AND ta.artist_id = ${src}`)
        : await tx.queryRowsAsync(sql`-- reassignReleaseTracks find label tracks
            SELECT tl.track_id AS "trackId", NULL AS role
            FROM release__track rt
              JOIN track__label tl ON tl.track_id = rt.track_id
            WHERE rt.release_id = ${rel} AND tl.label_id = ${src}`)

    for (const { trackId, role } of tracks) {
      const targetRole = targetType === 'artist' ? role || 'author' : null
      if (targetType === 'artist') {
        await tx.queryAsync(sql`-- reassignReleaseTracks add artist
          INSERT INTO track__artist (track_id, artist_id, track__artist_role)
          VALUES (${trackId}, ${tgt}, ${targetRole})
          ON CONFLICT ON CONSTRAINT track__artist_track_id_artist_id_track__artist_role_key DO NOTHING`)
      } else {
        await tx.queryAsync(sql`-- reassignReleaseTracks add label
          INSERT INTO track__label (track_id, label_id)
          VALUES (${trackId}, ${tgt})
          ON CONFLICT ON CONSTRAINT track__label_track_id_label_id_key DO NOTHING`)
      }

      if (sourceType === 'artist') {
        if (role) {
          await tx.queryAsync(sql`-- reassignReleaseTracks remove artist (role)
            DELETE FROM track__artist WHERE track_id = ${trackId} AND artist_id = ${src} AND track__artist_role = ${role}`)
        } else {
          await tx.queryAsync(sql`-- reassignReleaseTracks remove artist
            DELETE FROM track__artist WHERE track_id = ${trackId} AND artist_id = ${src}`)
        }
      } else {
        await tx.queryAsync(sql`-- reassignReleaseTracks remove label
          DELETE FROM track__label WHERE track_id = ${trackId} AND label_id = ${src}`)
      }
      reassignedTrackIds.push(trackId)
      reassigned++
    }

    // Rebuild the cached track_details JSON so search reflects the new credits
    // instead of the old ones.
    await refreshTrackDetails(tx, reassignedTrackIds)
  })

  logger.info(`reassignReleaseTracks: release ${rel} ${sourceType} ${src} -> ${targetType} ${tgt} (${reassigned} tracks)`, {
    operation: 'reassignReleaseTracks',
    releaseId: rel,
    reassigned,
    added: { type: targetType, id: tgt },
    removed: { type: sourceType, id: src },
  })
  return { reassigned }
}

// After reassigning, neutralise the source: clear the bogus Bandcamp store URL
// (artists only — the label URL is NOT NULL) so it can't re-absorb, then delete
// it if nothing references it anymore.
module.exports.cleanupMislabeledSource = async (type, id) => {
  if (!MISLABELED_ENTITY_TYPES.includes(type)) throw new Error(`Unsupported entity type: ${type}`)
  const parsedId = parseInt(id, 10)
  if (Number.isNaN(parsedId)) throw new Error('Invalid id')

  if (type === 'artist') {
    const [{ name: artistName } = {}] = await pg.queryRowsAsync(
      sql`SELECT artist_name AS name FROM artist WHERE artist_id = ${parsedId}`,
    )
    const storeArtistRows = await pg.queryRowsAsync(sql`-- cleanupMislabeledSource store__artist before
      SELECT store__artist_id       AS "storeArtistId"
           , store_id               AS "storeId"
           , store__artist_store_id AS "storeArtistStoreId"
           , store__artist_url      AS url
           , store__artist_source   AS source
      FROM store__artist WHERE artist_id = ${parsedId}`)

    await pg.queryAsync(sql`-- cleanupMislabeledSource clear artist url
      UPDATE store__artist
      SET store__artist_url = NULL, store__artist_store_id = NULL
      WHERE artist_id = ${parsedId}
        AND store_id = (SELECT store_id FROM store WHERE store_url = ${BANDCAMP_STORE_URL})`)

    const [{ empty }] = await pg.queryRowsAsync(sql`-- cleanupMislabeledSource artist empty?
      SELECT NOT EXISTS (SELECT 1 FROM track__artist WHERE artist_id = ${parsedId})
         AND NOT EXISTS (SELECT 1
                         FROM store__artist_watch saw
                           JOIN store__artist sa ON sa.store__artist_id = saw.store__artist_id
                         WHERE sa.artist_id = ${parsedId}) AS empty`)
    if (!empty) {
      logger.info(`cleanupMislabeledSource: cleared Bandcamp URL for artist ${parsedId}, kept (not empty)`, {
        operation: 'cleanupMislabeledSource',
        type,
        artistId: parsedId,
        artistName,
        storeArtistRowsCleared: storeArtistRows,
        deleted: false,
      })
      return { deleted: false }
    }
    try {
      const audit = {
        operation: 'cleanupMislabeledSource',
        type,
        artistId: parsedId,
        artistName,
        storeArtistRowsCleared: storeArtistRows,
        deleted: true,
      }
      await BPromise.using(pg.getTransaction(), async (tx) => {
        audit.artistIgnoresRemoved = (
          await tx.queryRowsAsync(sql`SELECT meta_account_user_id AS "userId" FROM user__artist_ignore WHERE artist_id = ${parsedId}`)
        ).map((r) => r.userId)
        audit.artistLabelIgnoresRemoved = await tx.queryRowsAsync(
          sql`SELECT meta_account_user_id AS "userId", label_id AS "labelId" FROM user__artist__label_ignore WHERE artist_id = ${parsedId}`,
        )
        audit.artistGenresRemoved = (
          await tx.queryRowsAsync(sql`SELECT genre_id AS "genreId" FROM artist__genre WHERE artist_id = ${parsedId}`)
        ).map((r) => r.genreId)
        await tx.queryAsync(sql`DELETE FROM user__artist_ignore WHERE artist_id = ${parsedId}`)
        await tx.queryAsync(sql`DELETE FROM user__artist__label_ignore WHERE artist_id = ${parsedId}`)
        await tx.queryAsync(sql`DELETE FROM artist__genre WHERE artist_id = ${parsedId}`)
        await tx.queryAsync(sql`DELETE FROM store__artist WHERE artist_id = ${parsedId}`)
        await tx.queryAsync(sql`DELETE FROM artist WHERE artist_id = ${parsedId}`)
      })
      logger.info(`cleanupMislabeledSource: deleted artist ${parsedId} ("${artistName}")`, audit)
      return { deleted: true }
    } catch (e) {
      logger.warn(`Could not delete mislabeled artist ${parsedId}: ${e.message}`)
      return { deleted: false }
    }
  }

  const [{ name: labelName } = {}] = await pg.queryRowsAsync(
    sql`SELECT label_name AS name FROM label WHERE label_id = ${parsedId}`,
  )
  const [{ empty }] = await pg.queryRowsAsync(sql`-- cleanupMislabeledSource label empty?
    SELECT NOT EXISTS (SELECT 1 FROM track__label WHERE label_id = ${parsedId})
       AND NOT EXISTS (SELECT 1
                       FROM store__label_watch slw
                         JOIN store__label sl ON sl.store__label_id = slw.store__label_id
                       WHERE sl.label_id = ${parsedId}) AS empty`)
  if (!empty) return { deleted: false }
  try {
    const audit = {
      operation: 'cleanupMislabeledSource',
      type,
      labelId: parsedId,
      labelName,
      deleted: true,
    }
    await BPromise.using(pg.getTransaction(), async (tx) => {
      audit.storeLabelRowsRemoved = await tx.queryRowsAsync(sql`-- cleanupMislabeledSource store__label before
        SELECT store__label_id       AS "storeLabelId"
             , store_id              AS "storeId"
             , store__label_store_id AS "storeLabelStoreId"
             , store__label_url      AS url
             , store__label_source   AS source
        FROM store__label WHERE label_id = ${parsedId}`)
      await tx.queryAsync(sql`DELETE FROM store__label WHERE label_id = ${parsedId}`)
      await tx.queryAsync(sql`DELETE FROM label WHERE label_id = ${parsedId}`)
    })
    logger.info(`cleanupMislabeledSource: deleted label ${parsedId} ("${labelName}")`, audit)
    return { deleted: true }
  } catch (e) {
    logger.warn(`Could not delete mislabeled label ${parsedId}: ${e.message}`)
    return { deleted: false }
  }
}

// Detach a mislabeled Bandcamp page from an artist without deleting the artist:
// clear its Bandcamp store URL (so a future import can't re-absorb tracks onto
// it) and resolve the mislabeled flag, leaving the artist and all its track
// credits intact. Use when the artist is legitimate but was wrongly linked to a
// Bandcamp page.
module.exports.removeArtistUrl = async (id) => {
  const parsedId = parseInt(id, 10)
  if (Number.isNaN(parsedId)) throw new Error('Invalid id')

  const storeArtistRowsCleared = await pg.queryRowsAsync(sql`-- removeArtistUrl store__artist before
    SELECT store__artist_id  AS "storeArtistId"
         , store__artist_url AS url
    FROM store__artist
    WHERE artist_id = ${parsedId}
      AND store_id = (SELECT store_id FROM store WHERE store_url = ${BANDCAMP_STORE_URL})
      AND store__artist_url IS NOT NULL`)

  await BPromise.using(pg.getTransaction(), async (tx) => {
    await tx.queryAsync(sql`-- removeArtistUrl clear url
      UPDATE store__artist
      SET store__artist_url = NULL, store__artist_store_id = NULL
      WHERE artist_id = ${parsedId}
        AND store_id = (SELECT store_id FROM store WHERE store_url = ${BANDCAMP_STORE_URL})`)
    await tx.queryAsync(sql`-- removeArtistUrl clear flag
      DELETE FROM bandcamp_mislabeled_artist
      WHERE artist_id = ${parsedId} AND bandcamp_mislabeled_artist_status = 'new'`)
  })

  logger.info(`removeArtistUrl: cleared Bandcamp URL for artist ${parsedId}`, {
    operation: 'removeArtistUrl',
    artistId: parsedId,
    storeArtistRowsCleared,
  })
  return { cleared: storeArtistRowsCleared.length }
}

// --- Artist splitting -------------------------------------------------------

module.exports.getArtistSplitCandidates = async () => getArtistSplitCandidates()

module.exports.ignoreArtistSplitCandidate = async (artistId) => {
  const parsed = parseInt(artistId, 10)
  if (Number.isNaN(parsed)) throw new Error('Invalid id')
  await ignoreArtistSplitCandidate(parsed)
}

// Tracks credited to an artist, each with its full set of credits (artist id,
// name and role) so the admin can see and edit every track's attribution. Used
// by the split inspect page; works for any artist, flagged or not.
module.exports.getArtistTracks = async (artistId) => {
  const parsedId = parseInt(artistId, 10)
  if (Number.isNaN(parsedId)) throw new Error('Invalid id')
  return pg.queryRowsAsync(
    // language=PostgreSQL
    sql`-- getArtistTracks
SELECT DISTINCT ON (t.track_id)
       t.track_id            AS id
     , t.track_title         AS title
     , t.track_version       AS version
     , ta.track__artist_role AS role
     , r.release_name        AS "releaseName"
     , sr.store__release_url AS "releaseUrl"
     , st.store__track_url   AS "trackUrl"
     , (SELECT JSON_AGG(JSON_BUILD_OBJECT('artistId', a2.artist_id, 'name', a2.artist_name,
                                          'role', ta2.track__artist_role)
                        ORDER BY ta2.track__artist_role, a2.artist_name)
        FROM track__artist ta2 JOIN artist a2 ON a2.artist_id = ta2.artist_id
        WHERE ta2.track_id = t.track_id) AS credits
FROM
  track__artist ta
  JOIN track t ON t.track_id = ta.track_id
  LEFT JOIN release__track rt ON rt.track_id = t.track_id
  LEFT JOIN release r ON r.release_id = rt.release_id
  LEFT JOIN store s ON s.store_url = ${BANDCAMP_STORE_URL}
  LEFT JOIN store__release sr ON sr.release_id = r.release_id AND sr.store_id = s.store_id
  LEFT JOIN store__track st ON st.track_id = t.track_id AND st.store_id = s.store_id
WHERE ta.artist_id = ${parsedId}
ORDER BY t.track_id, r.release_name`,
  )
}

// Resolve a split/credit target to an artist id within a transaction. A target
// is either an existing artist ({ artistId }) or a new one to create by name
// ({ name }); artist names are not unique, so a named target always inserts.
const resolveTargetArtistId = async (tx, target) => {
  if (target && target.artistId != null && target.artistId !== '') {
    const id = parseInt(target.artistId, 10)
    if (Number.isNaN(id)) throw new Error('Invalid target artist id')
    const [row] = await tx.queryRowsAsync(sql`SELECT artist_id FROM artist WHERE artist_id = ${id}`)
    if (!row) throw new Error(`Target artist ${id} not found`)
    return id
  }
  const name = (target && target.name ? target.name : '').trim()
  if (!name) throw new Error('Each target needs an existing artist or a name')
  const [created] = await tx.queryRowsAsync(
    sql`-- resolveTargetArtistId create
INSERT INTO artist (artist_name) VALUES (${name}) RETURNING artist_id`,
  )
  return created.artist_id
}

// Carry the source artist's followers over to the split targets, then retire
// the source. Each user following the source becomes a follower of every target
// that has a store presence (a store__artist row that can host a watch); new
// artists created by name during the split have no store page to follow, so
// they receive no watchers. The source's own credits are already gone, so
// removing it just clears the rows that reference it (split candidate,
// mislabeled flags, store mappings + their watches, genres and ignores all
// cascade or are cleared here). Runs in its own transaction so a failure here
// cannot roll back the already-applied re-crediting; if a follower could not be
// rehomed (no store-backed target) the source is kept rather than dropping the
// follow.
const retireSplitSource = async (sourceId, targetIds) => {
  const followers = await pg.queryRowsAsync(
    // language=PostgreSQL
    sql`-- retireSplitSource followers
SELECT DISTINCT sawu.meta_account_user_id AS "userId"
FROM
  store__artist_watch__user sawu
  JOIN store__artist_watch saw ON saw.store__artist_watch_id = sawu.store__artist_watch_id
  JOIN store__artist sa ON sa.store__artist_id = saw.store__artist_id
WHERE sa.artist_id = ${sourceId}`,
  )
  const followerUserIds = followers.map((f) => f.userId)

  // One store__artist per store-backed target to host the migrated follows.
  const targetStoreArtists =
    targetIds.length === 0
      ? []
      : await pg.queryRowsAsync(
          // language=PostgreSQL
          sql`-- retireSplitSource target store artists
SELECT DISTINCT ON (artist_id) artist_id AS "artistId", store__artist_id AS "storeArtistId"
FROM store__artist
WHERE artist_id = ANY (${targetIds})
ORDER BY artist_id, store__artist_id`,
        )

  // Followers exist but no target can hold a watch: keep the source so the
  // follow is not silently lost.
  if (followerUserIds.length > 0 && targetStoreArtists.length === 0) {
    await markArtistSplitCandidateSplit(pg, sourceId)
    logger.warn(
      `splitArtist: kept source artist ${sourceId} — it has ${followerUserIds.length} follower(s) but no split target has a store page to receive them`,
    )
    return { deleted: false, followersMigrated: 0, followerCount: followerUserIds.length }
  }

  try {
    let followersMigrated = 0
    await BPromise.using(pg.getTransaction(), async (tx) => {
      if (followerUserIds.length > 0) {
        for (const { storeArtistId } of targetStoreArtists) {
          await tx.queryAsync(
            // language=PostgreSQL
            sql`-- retireSplitSource ensure target watch
INSERT INTO store__artist_watch (store__artist_id) VALUES (${storeArtistId})
ON CONFLICT (store__artist_id) DO NOTHING`,
          )
          const [{ watchId }] = await tx.queryRowsAsync(
            sql`SELECT store__artist_watch_id AS "watchId" FROM store__artist_watch WHERE store__artist_id = ${storeArtistId}`,
          )
          const migrated = await tx.queryRowsAsync(
            // language=PostgreSQL
            sql`-- retireSplitSource migrate followers
INSERT INTO store__artist_watch__user (store__artist_watch_id, meta_account_user_id)
SELECT ${watchId}, UNNEST(${followerUserIds}::int[])
ON CONFLICT (store__artist_watch_id, meta_account_user_id) DO NOTHING
RETURNING meta_account_user_id AS "userId"`,
          )
          followersMigrated += migrated.length
        }
      }

      await tx.queryAsync(sql`DELETE FROM user__artist_ignore WHERE artist_id = ${sourceId}`)
      await tx.queryAsync(sql`DELETE FROM user__artist__label_ignore WHERE artist_id = ${sourceId}`)
      await tx.queryAsync(sql`DELETE FROM artist__genre WHERE artist_id = ${sourceId}`)
      // Drops the source's store__artist rows and, via ON DELETE CASCADE, its
      // own watches and the watcher rows now copied onto the targets.
      await tx.queryAsync(sql`DELETE FROM store__artist WHERE artist_id = ${sourceId}`)
      await tx.queryAsync(sql`DELETE FROM artist WHERE artist_id = ${sourceId}`)
    })
    return { deleted: true, followersMigrated, followerCount: followerUserIds.length }
  } catch (e) {
    logger.warn(`splitArtist: could not retire source artist ${sourceId}: ${e.message}`)
    await markArtistSplitCandidateSplit(pg, sourceId)
    return { deleted: false, followersMigrated: 0, followerCount: followerUserIds.length }
  }
}

// Split a combined artist into the individual artists it bundles. Every track
// credited to the source is re-credited to each target (preserving the original
// role), the source's genres are carried over, the source's own credits are
// dropped, affected tracks' cached details refreshed, the source's followers
// moved onto the targets, and the now-empty source retired. Targets may be
// existing artists or new ones created by name.
module.exports.splitArtist = async (sourceId, targets) => {
  const parsedSource = parseInt(sourceId, 10)
  if (Number.isNaN(parsedSource)) throw new Error('Invalid source artist id')
  if (!Array.isArray(targets) || targets.length < 2) {
    throw new Error('A split needs at least two target artists')
  }

  const { source, targetArtistIds, createdArtists, trackCount } = await BPromise.using(
    pg.getTransaction(),
    async (tx) => {
      const [src] = await tx.queryRowsAsync(sql`SELECT artist_name AS name FROM artist WHERE artist_id = ${parsedSource}`)
      if (!src) throw new Error(`Artist ${parsedSource} not found`)

      const resolved = []
      const created = []
      for (const target of targets) {
        const isNew = !(target && target.artistId != null && target.artistId !== '')
        const id = await resolveTargetArtistId(tx, target)
        if (id === parsedSource) throw new Error('Cannot split an artist into itself')
        if (isNew) created.push({ id, name: (target.name || '').trim() })
        resolved.push(id)
      }
      const uniqueTargetIds = [...new Set(resolved)]

      const credits = await tx.queryRowsAsync(
        sql`-- splitArtist source credits
SELECT track_id AS "trackId", track__artist_role AS role FROM track__artist WHERE artist_id = ${parsedSource}`,
      )
      const trackIds = [...new Set(credits.map((c) => c.trackId))]

      for (const { trackId, role } of credits) {
        for (const targetId of uniqueTargetIds) {
          await tx.queryAsync(
            // language=PostgreSQL
            sql`-- splitArtist add credit
INSERT INTO track__artist (track_id, artist_id, track__artist_role)
VALUES (${trackId}, ${targetId}, ${role})
ON CONFLICT ON CONSTRAINT track__artist_track_id_artist_id_track__artist_role_key DO NOTHING`,
          )
        }
      }

      for (const targetId of uniqueTargetIds) {
        await tx.queryAsync(
          // language=PostgreSQL
          sql`-- splitArtist carry genres
INSERT INTO artist__genre (artist_id, genre_id)
SELECT ${targetId}, genre_id FROM artist__genre WHERE artist_id = ${parsedSource}
ON CONFLICT DO NOTHING`,
        )
      }

      await tx.queryAsync(sql`DELETE FROM track__artist WHERE artist_id = ${parsedSource}`)
      await refreshTrackDetails(tx, trackIds)
      // Mark resolved up front; if the source can be deleted below the row goes
      // away via ON DELETE CASCADE, otherwise this keeps it off the list.
      await markArtistSplitCandidateSplit(tx, parsedSource)

      return { source: src, targetArtistIds: uniqueTargetIds, createdArtists: created, trackCount: trackIds.length }
    },
  )

  const { deleted, followersMigrated, followerCount } = await retireSplitSource(parsedSource, targetArtistIds)

  logger.info(
    `splitArtist: artist ${parsedSource} ("${source.name}") -> [${targetArtistIds.join(', ')}]` +
      (deleted ? ' (source deleted)' : ' (source kept)'),
    {
      operation: 'splitArtist',
      sourceArtistId: parsedSource,
      sourceName: source.name,
      targetArtistIds,
      createdArtists,
      trackCount,
      followerCount,
      followersMigrated,
      deleted,
    },
  )

  return { deleted, targetArtistIds, createdArtists, trackCount, followerCount, followersMigrated }
}

// Add an artist credit to a single track (used by the inspect page). The target
// may be an existing artist or a new one created by name; the role defaults to
// author.
module.exports.addArtistCredit = async (trackId, target, role) => {
  const parsedTrack = parseInt(trackId, 10)
  if (Number.isNaN(parsedTrack)) throw new Error('Invalid track id')
  const creditRole = role === 'remixer' ? 'remixer' : 'author'

  return BPromise.using(pg.getTransaction(), async (tx) => {
    const [track] = await tx.queryRowsAsync(sql`SELECT track_id FROM track WHERE track_id = ${parsedTrack}`)
    if (!track) throw new Error(`Track ${parsedTrack} not found`)
    const artistId = await resolveTargetArtistId(tx, target)
    await tx.queryAsync(
      // language=PostgreSQL
      sql`-- addArtistCredit
INSERT INTO track__artist (track_id, artist_id, track__artist_role)
VALUES (${parsedTrack}, ${artistId}, ${creditRole})
ON CONFLICT ON CONSTRAINT track__artist_track_id_artist_id_track__artist_role_key DO NOTHING`,
    )
    await refreshTrackDetails(tx, [parsedTrack])
    const [{ name }] = await tx.queryRowsAsync(sql`SELECT artist_name AS name FROM artist WHERE artist_id = ${artistId}`)
    logger.info(`addArtistCredit: track ${parsedTrack} += artist ${artistId} ("${name}", ${creditRole})`, {
      operation: 'addArtistCredit',
      trackId: parsedTrack,
      artistId,
      role: creditRole,
    })
    return { trackId: parsedTrack, artistId, name, role: creditRole }
  })
}

// Remove an artist credit from a single track (used by the inspect page).
module.exports.removeArtistCredit = async (trackId, artistId, role) => {
  const parsedTrack = parseInt(trackId, 10)
  const parsedArtist = parseInt(artistId, 10)
  if (Number.isNaN(parsedTrack) || Number.isNaN(parsedArtist)) throw new Error('Invalid id')

  return BPromise.using(pg.getTransaction(), async (tx) => {
    if (role) {
      await tx.queryAsync(
        sql`-- removeArtistCredit (role)
DELETE FROM track__artist WHERE track_id = ${parsedTrack} AND artist_id = ${parsedArtist} AND track__artist_role = ${role}`,
      )
    } else {
      await tx.queryAsync(
        sql`-- removeArtistCredit
DELETE FROM track__artist WHERE track_id = ${parsedTrack} AND artist_id = ${parsedArtist}`,
      )
    }
    await refreshTrackDetails(tx, [parsedTrack])
    logger.info(`removeArtistCredit: track ${parsedTrack} -= artist ${parsedArtist} (${role || 'any role'})`, {
      operation: 'removeArtistCredit',
      trackId: parsedTrack,
      artistId: parsedArtist,
      role: role || null,
    })
    return { trackId: parsedTrack, artistId: parsedArtist, role: role || null }
  })
}
