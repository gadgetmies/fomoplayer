# Tasks

## 1. A reference schema from db-migrate

- [x] 1.1 Migrate an empty database with the current db-migrate setup and save `pg_dump --schema-only --no-owner` of it as the reference (kept out of the repository); verify the dump lists the tables from the latest migration, `fingerprint` among them.
  - Done: db-migrate applied all 204; the dump has 82 tables, `store__track_preview_fingerprint_meta` among them. Its log was 6,814 lines, mostly SQL.

## 2. Convert the migrations

- [x] 2.1 Write `packages/back/scripts/convert-migrations.ts`, which reads each wrapper, finds the SQL files it actually runs (including the three irregular names and the two inline down statements), and writes `packages/back/db/migrations/<version>_<name>.sql` with `-- migrate:up` and `-- migrate:down` sections; verify it writes 204 files, and that each file's sections equal the SQL the wrapper ran.
  - The script runs each wrapper against a stand-in `db` that records the SQL passed to `runSql`, so each file holds what the wrapper ran. A separate check compared all 204 files with the SQL files the wrappers name (including the three irregular names and the two inline down statements): no difference.
- [x] 2.2 Give `20260523140000-update-beatport-genre-playlist-urls` the version `20260523140001`; verify the folder has no duplicate versions.
- [x] 2.3 Delete the 204 wrappers, `migrations/sqls/` (including the unused `20221018000000-init-up.sql`) and the conversion script, and commit the converted files; verify `git status` shows only these deletions and the new folder.
  - `migrations/manual/` (SQL run by hand) and `migrations/dumps/` moved to `db/manual/` and `db/dumps/` rather than being deleted.

## 3. Run migrations with dbmate

- [x] 3.1 Add `dbmate` to the back end's `dependencies` and remove `db-migrate` and `db-migrate-pg`; verify `yarn workspace fomoplayer_back dbmate --version` prints 2.38 or newer after `NODE_ENV=production yarn install --frozen-lockfile` in a clean clone.
  - dbmate 2.39.0.
- [x] 3.2 Write `packages/back/scripts/migrate.ts`: build the URL's `sslmode` from `DATABASE_USE_SSL`, then run `dbmate --migrations-table public.back_schema_migrations --migration-lock --no-dump-schema --wait migrate`; verify that on an empty database it applies all 204 migrations and the log shows file names and no SQL.
  - All 204 apply in under a second; the log is 408 lines of `Applying:`/`Applied:` names and times. Three 2018 migrations (`init`, `add-release-and-publish-dates`, `change-heard-to-timestamp`) had their own `begin;`/`commit;`, which ended db-migrate's transaction early and which dbmate refuses; those lines were removed so each runs in dbmate's transaction. dbmate's history column is plain `varchar`, not `varchar(128)`; adoption creates the same.
- [x] 3.3 Point `migrate`, `db-migrate:prod` and `db-migrate:prod:retry` in `packages/back/package.json` at the new script, add `migration:new` (`dbmate new`), and delete `scripts/db-migrate-with-retry.ts` and `database.json`; verify `yarn db-migrate:prod:retry` from the root migrates a scratch database.
  - The `migrate` script reads `.env.development`, as `db-migrate -e development` did.
- [x] 3.4 Compare `pg_dump --schema-only --no-owner` of a database migrated by dbmate with the reference from 1.1; verify the only difference is the history table (`back_schema_migrations` in place of `migrations`).
  - The only difference is `back_schema_migrations` in place of `migrations` and its sequence.
- [x] 3.5 Add `RUN yarn workspace fomoplayer_back dbmate --version` to the Dockerfile after its `minio` check; verify the image build step passes locally with the production install from 3.1.
  - Verified on the PR preview's Railway build: the step printed `dbmate version 2.39.0`.

## 4. Adopt the db-migrate history

- [x] 4.1 In `migrate.ts`, before dbmate runs and under advisory lock 48372615, copy the versions recorded in `migrations` into a new `back_schema_migrations`. Map the renamed migration by its old name, refuse unknown names and gaps, and do nothing when the new table exists or the old one doesn't. Verify with back-end tests covering: a full history (nothing runs, schema unchanged), a prefix history (only the rest runs), a gap (refused, names listed, nothing changed), an unknown name (refused), and a second run (no change).
  - Tests in `test/tests/migrations/adoption.ts`. The adoption step waits at most five minutes for the lock, as dbmate does.
- [x] 4.2 Verify that two `migrate.ts` runs started together against one database both succeed and apply each migration once (a back-end test that starts two processes).
  - Tests in `test/tests/migrations/concurrency.ts`, on an empty database and on one with db-migrate history. Without `--migration-lock` they fail.

## 5. Tests and checks

- [x] 5.1 Change `initDb` in `packages/back/test/lib/db.ts` to drop and recreate the `public` schema and then run `migrate.ts`; verify the full back-end suite passes (814 tests) and the browser tests pass (26).
  - The suite passed with 832 tests (the 814 plus the 18 new migration tests), and the browser tests passed (26).
- [x] 5.2 Add `test/tests/migrations/rollback.ts`: migrate a scratch database, roll back every migration with `dbmate rollback`, migrate again and compare the schema dumps, and check that versions are unique; verify it passes, and fails when a down section is emptied on purpose.
  - The check applies the migrations one at a time and rolls each back on its own, so it names the migration whose down section is wrong (emptying `add-cart-review`'s down section fails it, naming that file). The schema is compared with a catalog query instead of `pg_dump`: CI runs PostgreSQL 17 with the Debian `pg_dump` 15, which refuses a newer server. 16 migrations from 2020–2024 never rolled back exactly; they are listed as known exceptions in the test. `fingerprint-meta-version`'s down section now restores the column default it had.
- [x] 5.3 Update the CI workflows that create the test database if they call db-migrate (`node.js.yml`, `pr-demo-local.yml`); verify a CI run passes.
  - Neither workflow calls db-migrate; they only create the empty test database, which stays. CI on the PR passed (test, browser-test, both demos).

## 6. Lint, docs and the JavaScript check

- [x] 6.1 Remove the migrations block and `eslint-rules/migration-console-log.ts` from `eslint.config.ts`, and the `packages/back/migrations/` entry from `.github/scripts/no-new-javascript.test.js`; verify `yarn lint` and `node --test .github/scripts/no-new-javascript.test.js` pass.
- [x] 6.2 Update `AGENTS.md`, `docs/typescript.md`, the back end's README and every doc that tells how to add a migration (search for `db-migrate`); verify a search for `db-migrate` finds only this change's documents and the archived ones.
  - `db-migrate` is still found in: the kept script names `db-migrate:prod` and `db-migrate:prod:retry`; `scripts/migrate.ts` and the migration tests, which handle db-migrate's history; a comment in `20231225131918_change-radiator-config-table-schema.sql`; dated plan and design records in `docs/superpowers/`; and other open changes in `openspec/changes/`. Those records were left as written.

## 7. Deploy

- [x] 7.1 Restore a copy of production's database into a scratch database and run `migrate.ts` against it; verify adoption records all 204 migrations, nothing runs, and the schema dump is unchanged.
  - Done on production itself instead of a copy, by the deploy of #500 (2026-12-30): the pre-deploy log reads `migrate: skipped db-migrate history entries that name no migration: 20210619094315-init` and `migrate: recorded the 205 migrations from db-migrate's history in back_schema_migrations`, and no migration ran. Production's schema was not compared with a dump: what `20210619094315-init` did is still unknown.
- [x] 7.2 Deploy to a pull-request preview and read the pre-deploy log; verify it shows adoption and no SQL, and that the preview demo passes.
  - Partly verified: the preview deploy succeeded, its pre-deploy log names each migration with its duration and holds no SQL, and the preview demo passed. Railway gave the PR a new, empty database, so all 204 migrations were applied and adoption did not run there; adoption is still to be shown on a database db-migrate migrated (see 7.1).
  - After the merge, `preview_base` adopted its history (205 migrations). Production refused adoption because its history lists three entries that name no migration: `20210227210535-add-job-runs-up.sql`, `20210227130031-add-beatport-watches-up.sql` and `20210619094315-init`. Production kept running the previous deploy.
- [x] 7.3 Teach adoption production's stray entries: each `-up.sql` entry counts as its migration, and `20210619094315-init` is skipped and named in the log; any other unknown entry is still refused. Verify with adoption tests, then with production's next deploy log.
  - Three adoption tests cover it: the stray entries next to the migrations' own entries, the `-up.sql` entries in place of them, and the log line naming the skipped entry. An unknown entry is still refused. The back-end suite passes (836). Production's deploy log after the merge shows both lines, and no migration ran (see 7.1).

## Workflow follow-up

- After a release cycle on dbmate in production, add a migration that drops db-migrate's `migrations` table and its sequence.
- Archived on 2026-12-30, after production's deploy.
