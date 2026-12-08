// Seeding helpers for the admin Radiator demo tests.
//
// The Radiator view charts the results of the radiator SQL jobs
// (jobs/radiator/queries/*.sql) recorded as job_run rows, picked via a saved
// radiator_config preset. Track data comes from the shared, reset-safe
// seedTracks helper (Beatport fixtures); these helpers add the presets and the
// job_run rows on top — either directly via pg (local) or through the admin
// API (preview), so the same browser steps can assert against both.

import type { Page } from 'playwright'
import * as fs from 'fs'
import * as path from 'path'
import sql from 'sql-template-strings'
import { pg } from './db'

const QUERIES_DIR = path.resolve(__dirname, '../../jobs/radiator/queries')

const radiatorPresets = [
  {
    name: 'Added tracks by store',
    lens: `[
  L.elems,
  L.when(x => x.job_name === 'added-tracks-by-store.sql'),
  'results',
  L.elems,
  L.when(r => r.success),
  L.choose(r => ['result', L.elems, L.getter(row => ({ time: r.started.slice(0, 10), label: row.store_name, value: Number(row.count) }))])
]`,
    config: JSON.stringify(
      {
        type: 'bar',
        options: {
          responsive: true,
          plugins: { legend: { position: 'top' }, title: { display: true, text: 'Added tracks by store' } },
        },
      },
      null,
      2,
    ),
  },
]

const ADDED_TRACKS_JOB = 'added-tracks-by-store.sql'

// ── Local: seed straight into the database ───────────────────────────────────

export const seedRadiatorPresetsViaDb = async () => {
  for (const { name, lens, config } of radiatorPresets) {
    await pg.queryAsync(sql`
      INSERT INTO radiator_config (radiator_config_name, radiator_config_lens, radiator_config_config)
      VALUES (${name}, ${lens}, ${config})
      ON CONFLICT (radiator_config_name) DO UPDATE
        SET radiator_config_lens = EXCLUDED.radiator_config_lens,
            radiator_config_config = EXCLUDED.radiator_config_config
    `)
  }
}

export const runRadiatorJobsViaDb = async () => {
  const query = fs.readFileSync(path.join(QUERIES_DIR, ADDED_TRACKS_JOB), 'utf8')
  await pg.queryAsync(sql`INSERT INTO job (job_name) VALUES (${ADDED_TRACKS_JOB}) ON CONFLICT DO NOTHING`)
  const result = await pg.queryRowsAsync(query)
  await pg.queryAsync(sql`
    INSERT INTO job_run (job_id, job_run_ended, job_run_success, job_run_result)
    SELECT job_id, NOW(), TRUE, ${JSON.stringify(result)}
    FROM job WHERE job_name = ${ADDED_TRACKS_JOB}
  `)
}

// A week of runs of a query listing a row per missing preview: what froze the Data section before it summarised the
// runs. Only seeded locally: through the API, a query this large now fails instead of storing its rows.
const LARGE_RESULT_JOB = 'missing-previews.sql'

export const seedLargeRadiatorRunsViaDb = async ({ runs = 7, rowsPerRun = 20000 } = {}) => {
  const rows = Array.from({ length: rowsPerRun }, (_, i) => ({
    track_id: i,
    store__track_id: i,
    store__track_preview_id: i,
    store__track_preview_url: `https://example.com/previews/${i}.mp3`,
    store__track_preview_missing: true,
  }))
  await pg.queryAsync(sql`INSERT INTO job (job_name) VALUES (${LARGE_RESULT_JOB}) ON CONFLICT DO NOTHING`)
  for (let day = 0; day < runs; day++) {
    await pg.queryAsync(sql`
      INSERT INTO job_run (job_id, job_run_started, job_run_ended, job_run_success, job_run_result)
      SELECT job_id, NOW() - ${`${day} days`}::INTERVAL, NOW() - ${`${day} days`}::INTERVAL, TRUE, ${JSON.stringify(rows)}
      FROM job WHERE job_name = ${LARGE_RESULT_JOB}
    `)
  }
}

// ── Preview: seed through the admin API (requires an admin session) ──────────
//
// Use a browser-side fetch (via page.evaluate) so requests go through the
// browser network with the logged-in session cookie, bypassing the
// Node-process http interceptors that otherwise crash on passthrough.

const postViaBrowser = (page: Page, path: string, body: unknown) =>
  page.evaluate(
    async ({ path, body }) => {
      const r = await fetch(path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      })
      return { status: r.status, text: await r.text() }
    },
    { path, body },
  )

const adminError = (path: string, { status, text }: { status: number; text: string }) =>
  new Error(
    `POST ${path} failed: HTTP ${status} — ${text}. The session user is not an admin. ` +
      'On a preview, the Actions bot is granted admin from its OIDC sub via the ' +
      'preview-admin environment (ensure the preview is running current code); ' +
      'locally, ADMIN_USER_SUBS must include the test user OIDC subject.',
  )

export const seedRadiatorPresetsViaApi = async (page: Page) => {
  for (const { name, lens, config } of radiatorPresets) {
    const res = await postViaBrowser(page, '/api/admin/radiator/config', { name, lens, config })
    if (res.status < 200 || res.status >= 300) throw adminError('/api/admin/radiator/config', res)
  }
}

export const runRadiatorJobsViaApi = async (page: Page) => {
  const path = `/api/admin/jobs/${ADDED_TRACKS_JOB}/run`
  const res = await postViaBrowser(page, path, null)
  if (res.status < 200 || res.status >= 300) throw adminError(path, res)
}

export const radiatorPresetNames = radiatorPresets.map(({ name }) => name)

export { ADDED_TRACKS_JOB }
