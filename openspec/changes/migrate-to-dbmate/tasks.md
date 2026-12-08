# Tasks

## 1. A reference schema from db-migrate

- [ ] 1.1 Migrate an empty database with the current db-migrate setup and save `pg_dump --schema-only --no-owner` of it as the reference (kept out of the repository); verify the dump lists the tables from the latest migration, `fingerprint` among them.

## 2. Convert the migrations

- [ ] 2.1 Write `packages/back/scripts/convert-migrations.ts`, which reads each wrapper, finds the SQL files it actually runs (including the three irregular names and the two inline down statements), and writes `packages/back/db/migrations/<version>_<name>.sql` with `-- migrate:up` and `-- migrate:down` sections; verify it writes 204 files, and that each file's sections equal the SQL the wrapper ran.
- [ ] 2.2 Give `20260523140000-update-beatport-genre-playlist-urls` the version `20260523140001`; verify the folder has no duplicate versions.
- [ ] 2.3 Delete the 204 wrappers, `migrations/sqls/` (including the unused `20221018000000-init-up.sql`) and the conversion script, and commit the converted files; verify `git status` shows only these deletions and the new folder.

## 3. Run migrations with dbmate

- [ ] 3.1 Add `dbmate` to the back end's `dependencies` and remove `db-migrate` and `db-migrate-pg`; verify `yarn workspace fomoplayer_back dbmate --version` prints 2.38 or newer after `NODE_ENV=production yarn install --frozen-lockfile` in a clean clone.
- [ ] 3.2 Write `packages/back/scripts/migrate.ts`: build the URL's `sslmode` from `DATABASE_USE_SSL`, then run `dbmate --migrations-table public.back_schema_migrations --migration-lock --no-dump-schema --wait migrate`; verify that on an empty database it applies all 204 migrations and the log shows file names and no SQL.
- [ ] 3.3 Point `migrate`, `db-migrate:prod` and `db-migrate:prod:retry` in `packages/back/package.json` at the new script, add `migration:new` (`dbmate new`), and delete `scripts/db-migrate-with-retry.ts` and `database.json`; verify `yarn db-migrate:prod:retry` from the root migrates a scratch database.
- [ ] 3.4 Compare `pg_dump --schema-only --no-owner` of a database migrated by dbmate with the reference from 1.1; verify the only difference is the history table (`back_schema_migrations` in place of `migrations`).
- [ ] 3.5 Add `RUN yarn workspace fomoplayer_back dbmate --version` to the Dockerfile after its `minio` check; verify the image build step passes locally with the production install from 3.1.

## 4. Adopt the db-migrate history

- [ ] 4.1 In `migrate.ts`, before dbmate runs and under advisory lock 48372615, copy the versions recorded in `migrations` into a new `back_schema_migrations`. Map the renamed migration by its old name, refuse unknown names and gaps, and do nothing when the new table exists or the old one doesn't. Verify with back-end tests covering: a full history (nothing runs, schema unchanged), a prefix history (only the rest runs), a gap (refused, names listed, nothing changed), an unknown name (refused), and a second run (no change).
- [ ] 4.2 Verify that two `migrate.ts` runs started together against one database both succeed and apply each migration once (a back-end test that starts two processes).

## 5. Tests and checks

- [ ] 5.1 Change `initDb` in `packages/back/test/lib/db.ts` to drop and recreate the `public` schema and then run `migrate.ts`; verify the full back-end suite passes (814 tests) and the browser tests pass (26).
- [ ] 5.2 Add `test/tests/migrations/rollback.ts`: migrate a scratch database, roll back every migration with `dbmate rollback`, migrate again and compare the schema dumps, and check that versions are unique; verify it passes, and fails when a down section is emptied on purpose.
- [ ] 5.3 Update the CI workflows that create the test database if they call db-migrate (`node.js.yml`, `pr-demo-local.yml`); verify a CI run passes.

## 6. Lint, docs and the JavaScript check

- [ ] 6.1 Remove the migrations block and `eslint-rules/migration-console-log.ts` from `eslint.config.ts`, and the `packages/back/migrations/` entry from `.github/scripts/no-new-javascript.test.js`; verify `yarn lint` and `node --test .github/scripts/no-new-javascript.test.js` pass.
- [ ] 6.2 Update `AGENTS.md`, `docs/typescript.md`, the back end's README and every doc that tells how to add a migration (search for `db-migrate`); verify a search for `db-migrate` finds only this change's documents and the archived ones.

## 7. Deploy

- [ ] 7.1 Restore a copy of production's database into a scratch database and run `migrate.ts` against it; verify adoption records all 204 migrations, nothing runs, and the schema dump is unchanged.
- [ ] 7.2 Deploy to a pull-request preview and read the pre-deploy log; verify it shows adoption and no SQL, and that the preview demo passes.

## Workflow follow-up

- After a release cycle on dbmate in production, add a migration that drops db-migrate's `migrations` table and its sequence.
- Archive the change once it is merged and deployed.
