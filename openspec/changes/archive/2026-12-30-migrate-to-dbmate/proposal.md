# Proposal

## Why

Database migrations run with db-migrate, which needs a JavaScript wrapper for every migration: 204 wrappers that
each only read an `-up.sql` or `-down.sql` file and run it. Most of those wrappers also print the whole SQL of every
migration they run, so a deploy log is mostly SQL. Separately, the database is shared: the Python analyser connects to
it too, and other services may need their own schema changes later. They need their own migration history, so they
don't depend on the back end's.

## What Changes

- Replace db-migrate with dbmate, a single-binary migration tool that runs plain SQL files and is published on npm.
- Each migration becomes one SQL file, `packages/back/db/migrations/<version>_<name>.sql`, with `-- migrate:up` and
  `-- migrate:down` sections. The 204 JavaScript wrappers and the `migrations/sqls/` folder are removed.
- Deploy logs name each migration as it is applied and how long it took. They never contain its SQL.
- Two deploys that start together (the back end on Railway and a pull-request preview, or two restarts) wait for each
  other instead of both applying the same migration.
- The back end's history is kept in a table of its own, `back_schema_migrations`, so another service sharing the
  database can keep its own history next to it.
- **BREAKING (for databases that already exist):** the first deploy with dbmate copies the history db-migrate kept
  in its `migrations` table into the new table, so no migration runs twice. A database that db-migrate has not fully
  migrated is refused, with a message naming the migrations it lacks.
- The test database is reset by dropping and recreating its schema, then applying every migration, instead of
  running every down migration and then every up migration.
- `yarn migrate`, `yarn db-migrate:prod` and `yarn db-migrate:prod:retry` keep working under the same names, so the
  Railway pre-deploy command does not change. Creating a new migration gets its own script, `yarn migration:new <name>`.

## Capabilities

### New Capabilities

- `database-migrations`: how schema changes are written, applied on deploy and in tests, logged, kept apart per
  service, and adopted from the previous tool's history.

### Modified Capabilities

None.

## Impact

- **Code:** `packages/back/migrations/**` (204 JavaScript wrappers and 407 SQL files) becomes
  `packages/back/db/migrations/*.sql` (204 files). `packages/back/scripts/db-migrate-with-retry.ts`,
  `packages/back/test/lib/db.ts`, `packages/back/database.json` and the back end's `package.json` scripts change.
- **Dependencies:** adds `dbmate` to the back end's `dependencies`, since the production image installs without
  development packages. Removes `db-migrate` and `db-migrate-pg`.
- **Lint and checks:** the ESLint rule against `console.log` in migrations (`eslint-rules/migration-console-log.ts`)
  goes, as there is no JavaScript left to lint. The migrations entry leaves the list of files allowed to stay
  JavaScript (`.github/scripts/no-new-javascript.test.js`), which then holds only the Safari wrapper's page script and
  the CLI's two launcher scripts.
- **Deployments:** production and every pull-request preview adopt their history on their first deploy with dbmate.
  The Railway pre-deploy command stays the same.
- **Docs:** `AGENTS.md`, `docs/typescript.md`, the back end's README and any doc that tells how to add a migration.
