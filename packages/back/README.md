# Fomo Player back end

## Database migrations

Schema changes are [dbmate](https://github.com/amacneil/dbmate) migrations: one plain SQL file each, in
`db/migrations/`, named `<version>_<description>.sql`. The version is a 14-digit timestamp, and migrations run in
version order.

### Adding a migration

```bash
yarn workspace fomoplayer_back migration:new add-track-bpm
```

This creates `db/migrations/<now>_add-track-bpm.sql` with two sections. Write the change under `-- migrate:up` and
what undoes it under `-- migrate:down`:

```sql
-- migrate:up
ALTER TABLE track ADD COLUMN track_bpm NUMERIC;

-- migrate:down
ALTER TABLE track DROP COLUMN track_bpm;
```

- Each migration runs in a transaction, so a failing one leaves nothing behind. Don't write `BEGIN` or `COMMIT` in
  it. A statement that cannot run in a transaction (such as `CREATE INDEX CONCURRENTLY`) needs
  `-- migrate:up transaction:false`; run such statements by hand instead when they would hold up a deploy.
- The down section must undo the up section exactly. The back-end suite checks this for every migration
  (`test/tests/migrations/rollback.ts`), and fails naming any migration whose down section leaves something behind.
- New tables follow the column naming rules in `AGENTS.md` (the code uses `NATURAL JOIN`).
- SQL meant to be run by hand, once, against production lives in `db/manual/`. It is not a migration.

### Running migrations

| Command | Database |
| --- | --- |
| `yarn migrate` | development (`DATABASE_URL` in `packages/back/.env.development`) |
| `yarn db-migrate:prod`, `yarn db-migrate:prod:retry` | `DATABASE_URL`; Railway's pre-deploy command runs the second |
| `yarn test` | the test database is emptied and migrated from scratch before the tests |

All of them run `scripts/migrate.ts`, which runs `dbmate migrate`. It:

- waits for the database to accept connections, and for any other migration run on the same database to finish
  (dbmate's `--wait` and `--migration-lock`);
- prints the name of each migration it applies and how long it took, never its SQL;
- records the back end's history in `back_schema_migrations`, so another service sharing the database can keep its
  own history (the analyser would use `analyser_schema_migrations`);
- uses TLS when `DATABASE_USE_SSL` is set, as the app does (it adds `sslmode` to the URL when the URL has none).

### History from db-migrate

The back end used db-migrate until December 2026, which kept its history in the `migrations` table. On a database
that has `migrations` but no `back_schema_migrations`, the first run of `scripts/migrate.ts` copies that history into
`back_schema_migrations`, so no migration runs twice. It refuses a history with a gap (a migration missing before the
newest one recorded) or a name it does not know, and changes nothing. The `migrations` table is left in place, so the
previous release can still be deployed.
