import fs = require('fs')
import path = require('path')
import { Client } from 'pg'
import { MIGRATIONS_DIR } from '../../scripts/migrate'

// The SQL of one section of a migration file, named `<version>_<description>` as in db/migrations.
export const migrationSql = (name: string, section: 'up' | 'down') => {
  const text = fs.readFileSync(path.join(MIGRATIONS_DIR, `${name}.sql`), 'utf8')
  const match = text.match(/^-- migrate:up[^\n]*\n([\s\S]*?)^-- migrate:down[^\n]*\n([\s\S]*)$/m)
  if (!match) throw new Error(`${name}.sql has no -- migrate:up and -- migrate:down sections`)
  return section === 'up' ? match[1] : match[2]
}

const withClient = async <T>(databaseUrl: string, run: (client: Client) => Promise<T>) => {
  const client = new Client({ connectionString: databaseUrl })
  await client.connect()
  try {
    return await run(client)
  } finally {
    await client.end()
  }
}

export const query = <T extends Record<string, unknown> = Record<string, unknown>>(
  databaseUrl: string,
  text: string,
  values?: unknown[],
) => withClient(databaseUrl, async (client) => (await client.query<T>(text, values)).rows)

export interface ScratchDatabase {
  url: string
  drop: () => Promise<void>
}

// A database of its own next to the test database, so a test can migrate, roll back or break it without touching
// the shared one. Pass a template to start from a copy of another scratch database.
export const createScratchDatabase = async (template?: ScratchDatabase): Promise<ScratchDatabase> => {
  const adminUrl = process.env.DATABASE_URL as string
  const base = new URL(adminUrl)
  const name = `${decodeURIComponent(base.pathname.slice(1))}_scratch_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
  const templateName = template && decodeURIComponent(new URL(template.url).pathname.slice(1))
  await query(adminUrl, `CREATE DATABASE "${name}"${templateName ? ` TEMPLATE "${templateName}"` : ''}`)
  const url = new URL(adminUrl)
  url.pathname = `/${encodeURIComponent(name)}`
  return {
    url: url.toString(),
    drop: async () => {
      await query(adminUrl, `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
    },
  }
}

// A text description of the public schema, for comparing two databases. It covers what a migration creates: tables
// and their columns, constraints, indexes, views, sequences, types, functions, triggers, rules and extensions.
// (Read from the catalogs rather than with pg_dump, whose version must not be older than the server's.)
const SNAPSHOT_SQL = `
WITH rel AS (
  SELECT c.oid, c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND NOT (c.relname = ANY($1::text[]))
)
SELECT line FROM (
  SELECT 'extension ' || extname AS line FROM pg_extension
  UNION ALL
  SELECT 'relation ' || relkind::text || ' ' || relname FROM rel WHERE relkind NOT IN ('i', 'c', 't')
  UNION ALL
  SELECT 'column ' || rel.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
    || CASE WHEN a.attnotnull THEN ' not null' ELSE '' END
    || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '')
    || CASE WHEN a.attidentity <> '' THEN ' identity ' || a.attidentity::text ELSE '' END
    || CASE WHEN a.attgenerated <> '' THEN ' generated' ELSE '' END
  FROM rel JOIN pg_attribute a ON a.attrelid = rel.oid AND a.attnum > 0 AND NOT a.attisdropped
  LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE rel.relkind IN ('r', 'p', 'v', 'm', 'f', 'c')
  UNION ALL
  SELECT 'constraint ' || rel.relname || '.' || con.conname || ' ' || pg_get_constraintdef(con.oid)
  FROM pg_constraint con JOIN rel ON rel.oid = con.conrelid
  UNION ALL
  SELECT 'index ' || pg_get_indexdef(i.indexrelid) FROM pg_index i JOIN rel ON rel.oid = i.indrelid
  UNION ALL
  SELECT 'view ' || relname || ' ' || regexp_replace(pg_get_viewdef(oid), '\\s+', ' ', 'g') FROM rel WHERE relkind IN ('v', 'm')
  UNION ALL
  SELECT 'sequence ' || s.sequencename || ' ' || s.data_type || ' ' || s.increment_by || ' ' || s.min_value || ' '
    || s.max_value || ' ' || s.start_value
  FROM pg_sequences s WHERE s.schemaname = 'public' AND NOT (s.sequencename = ANY($1::text[]))
  UNION ALL
  SELECT 'type ' || t.typname || ' ' || t.typtype::text || coalesce(' ' || (
      SELECT string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = t.oid), '')
    || CASE WHEN t.typtype = 'd' THEN ' ' || format_type(t.typbasetype, t.typtypmod) ELSE '' END
  FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
  WHERE n.nspname = 'public' AND t.typtype IN ('e', 'd')
    AND NOT EXISTS (SELECT 1 FROM pg_depend dep WHERE dep.objid = t.oid AND dep.deptype = 'e')
  UNION ALL
  SELECT 'function ' || regexp_replace(pg_get_functiondef(p.oid), '\\s+', ' ', 'g')
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prokind IN ('f', 'p')
    AND NOT EXISTS (SELECT 1 FROM pg_depend dep WHERE dep.objid = p.oid AND dep.deptype = 'e')
  UNION ALL
  SELECT 'trigger ' || pg_get_triggerdef(tg.oid) FROM pg_trigger tg JOIN rel ON rel.oid = tg.tgrelid
  WHERE NOT tg.tgisinternal
  UNION ALL
  SELECT 'rule ' || r.rulename || ' ' || r.definition FROM pg_rules r
  WHERE r.schemaname = 'public' AND NOT (r.tablename = ANY($1::text[]))
) lines
ORDER BY line`

export const HISTORY_TABLES = ['back_schema_migrations', 'migrations', 'migrations_id_seq']

// The schema of the database, one object per line. The history tables are left out unless asked for.
export const schemaSnapshot = async (databaseUrl: string, { withHistory = false } = {}) =>
  (await query<{ line: string }>(databaseUrl, SNAPSHOT_SQL, [withHistory ? [] : HISTORY_TABLES]))
    .map((row) => row.line)
    .join('\n')

// The objects a migration created that are left in the public schema: everything but the history tables and what
// extensions own.
export const leftoverObjects = async (databaseUrl: string) =>
  (await schemaSnapshot(databaseUrl)).split('\n').filter((line) => line !== '' && !line.startsWith('extension '))
