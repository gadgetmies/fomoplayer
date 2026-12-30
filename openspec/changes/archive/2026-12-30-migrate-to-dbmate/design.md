# Design

## Context

See proposal.md for why. The facts below come from the repository and from dbmate's source (2.38.2:
`pkg/dbmate/db.go`, `pkg/driver/postgres/postgres.go`, `main.go`) and db-migrate's (0.11).

- **The wrappers only run SQL.** All 204 wrappers in `packages/back/migrations/` call `db.runSql` and nothing else.
  202 read `sqls/<own name>-up.sql` and `-down.sql`. Five are irregular:
  - `20220618140430-remove-user-details-from-track-details` reads `…-details.sql-up.sql` and `…-details.sql-down.sql`.
  - `20230805184334-also-store-the-isrc-in-track` reads `…-the-isrc-…-up.sql` but `…-also-store-isrc-in-track-down.sql`.
  - `20260125190446-add-frequency-bin-to-fingerprints` reads `…-add-f1-to-fingerprints-{up,down}.sql`.
  - `20260201000002-register-find-duplicates-job` and `20260523150000-register-check-beatport-genres-job` have their
    down SQL inline in the wrapper.
- **An unused SQL file.** `sqls/20221018000000-init-up.sql` has no wrapper and is never run.
- **A shared version.** `20260523140000-add-bandcamp-mislabeled-cache` and
  `20260523140000-update-beatport-genre-playlist-urls` share a timestamp. db-migrate keys its history on the whole
  name, dbmate on the version alone.
- **Transactions are the same.** db-migrate's PostgreSQL driver wraps each migration in `BEGIN`/`COMMIT`, and so
  does dbmate by default. No migration uses a statement that cannot run in a transaction: the concurrent index builds
  were run by hand, outside the migrations, as their comments say.
- **db-migrate's history.** The table `migrations (id, name, run_on)` holds names such as `/20181027103351-init`.
- **Where migrations run.** The Railway pre-deploy command runs `yarn db:wait && yarn db-migrate:prod:retry`.
  `scripts/db-migrate-with-retry.ts` retries while PostgreSQL reports "the database system is starting up". The tests
  call db-migrate's `reset()` and then `up()` in `test/lib/db.ts`.
- **What dbmate offers.**
  - `dbmate migrate` applies pending migrations; `dbmate up` also creates the database, which is not wanted here.
  - The log prints `Applying: <file>` and `Applied: <file> in <time>`. SQL is never printed.
  - `--migrations-table` takes `schema.table`.
  - `--migration-lock` (PostgreSQL only) takes a session advisory lock with a fixed key and waits for it, up to
    `--migration-lock-timeout`.
  - `--wait` and `--wait-timeout` wait for the database to accept connections.
  - `--no-dump-schema` stops it writing `db/schema.sql` with `pg_dump` after each run.
  - `--strict` fails when a pending migration is older than the newest applied one.
  - `-- migrate:up transaction:false` turns the transaction off for one migration.
  - The URL's `sslmode` decides TLS. dbmate uses `lib/pq`, whose default is `require`.

## Goals / Non-Goals

**Goals:**
- The schema is the same after the switch, byte for byte (`pg_dump --schema-only`).
- The deploy command and the script names stay as they are.

**Non-Goals:**
- Adding migrations for the analyser. This change only makes room for them.
- Squashing the 204 migrations into a baseline. That can be done later, and the converted files make it easier.

## Decisions

### dbmate over node-pg-migrate and Graphile Migrate
- **dbmate** runs plain SQL files with up and down sections, never prints SQL, keeps a configurable history table,
  and waits for a lock.
- **node-pg-migrate** also reads SQL files, but its command line prints every statement unless `--no-verbose` is
  given, which is easy to drop by mistake.
- **Graphile Migrate** keeps one history for the whole database, in the fixed schema `graphile_migrate` with a hash
  chain, so services cannot keep separate histories. Its lock fails instead of waiting, and it has no down migrations.

### One file per migration: `packages/back/db/migrations/<version>_<name>.sql`
- dbmate wants `<version>_<anything>.sql`. The 14-digit timestamp stays the version, so ordering is unchanged.
- The description keeps its hyphens: `20181027103351_init.sql`.
- The irregular wrappers are converted from the SQL they actually run, not from the file names one would expect.
- The two inline down statements become the `-- migrate:down` sections of their files.
- The unused `20221018000000-init-up.sql` is deleted.
- `db/migrations` is dbmate's default folder, which keeps the commands short.

### The shared version: `20260523140000-update-beatport-genre-playlist-urls` becomes `20260523140001`
db-migrate sorts by name, so `add-bandcamp-mislabeled-cache` ran first. Giving the second one the next free second
keeps that order. The adoption step maps it by its old name.

### History table: `public.back_schema_migrations`
The default `schema_migrations` would be the obvious name for whichever service migrates first. A table named after
the service leaves the default free and says whose history it is. The analyser would use `analyser_schema_migrations`.

### Adoption: a small TypeScript step before `dbmate migrate`
`scripts/migrate.ts` replaces `db-migrate-with-retry.ts` and keeps its job. In one transaction, under the same advisory
lock dbmate uses (key 48372615), it:
1. Does nothing more if `back_schema_migrations` exists, or if `migrations` does not (a new database).
2. Reads the names in `migrations` and maps each to its version. The one renamed migration is mapped by its old name.
3. Refuses if a name is unknown, or if a known migration older than the newest recorded one is missing.
4. Creates `back_schema_migrations (version varchar(128) primary key)`, the layout dbmate creates, and inserts the
   versions.

It leaves `migrations` in place, so going back to the previous release keeps working (see the Migration Plan).

The script then runs `dbmate --migrations-table public.back_schema_migrations --migration-lock --no-dump-schema
--wait migrate`, and passes on its output and exit code. dbmate's own `--wait` replaces the retry loop. `yarn db:wait`
stays in the pre-deploy command, since the command does not change.

### Tests: drop the schema, then `dbmate migrate`
`initDb` runs `DROP SCHEMA public CASCADE; CREATE SCHEMA public;` and the same `dbmate migrate`. That is quicker than
204 down migrations followed by 204 up migrations. The undo check takes over the job the down runs did.

### The undo check: a script the back-end suite runs once
`scripts/check-migration-rollback.ts` migrates a scratch database and then rolls back, one migration at a time with
`dbmate rollback`, until none is left. It then migrates again and compares `pg_dump --schema-only` before and after.
It runs as a back-end test file, so CI runs it with the suite. The same file checks that every version in the folder
is unique.

### TLS follows `DATABASE_USE_SSL`, as the app does
The app turns TLS on only when `DATABASE_USE_SSL` is set (`packages/shared/db/pg.ts`), and the migration step
follows the same setting. The script adds `sslmode=disable` to the URL it hands dbmate when the URL names
no `sslmode` and `DATABASE_USE_SSL` is unset, and `sslmode=require` when that variable is set. Without this, dbmate's
`lib/pq` would default to `require` and fail to connect.

## Risks / Trade-offs

- **A database that db-migrate has not fully migrated.** Previews branched from older code may lack migrations
  newer than their branch. → Adoption accepts any history that is a prefix of the ordered list. dbmate then applies
  the rest, with `--strict` off.
- **A gap in production's history.** If production has an out-of-order gap that db-migrate tolerated, the first
  deploy stops. → The script prints the missing names and changes nothing, so the previous release keeps running. Run
  adoption against a copy of production first.
- **A difference in a converted file.** → The conversion is scripted, and the check that the schema is identical
  compares `pg_dump --schema-only` of a database built by db-migrate with one built by dbmate.
- **One lock for every service.** dbmate's lock key is fixed, so the back end and the analyser would wait for each
  other even though their histories are separate. → This is acceptable: migrations take seconds, and serial runs are
  safer on a shared database.
- **A dbmate binary missing from the image.** The npm package installs the binary through platform-specific optional
  dependencies. → Add `RUN yarn workspace fomoplayer_back dbmate --version` to the Dockerfile, next to its `minio`
  check, so a missing binary fails the build instead of the deploy.

## Migration Plan

1. Merge with both histories in place. The first deploy anywhere runs adoption, then `dbmate migrate`, which
   finds nothing pending.
2. **Rollback:** redeploy the previous release. db-migrate's `migrations` table is untouched, so it carries on. A
   migration added after the switch exists only in `back_schema_migrations`. Rolling back past one needs its
   `-- migrate:down` section run by hand first.
3. Once production has run for a release cycle on dbmate, a follow-up migration can drop `migrations` and its
   sequence.
