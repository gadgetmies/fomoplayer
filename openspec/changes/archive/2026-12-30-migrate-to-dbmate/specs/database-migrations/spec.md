# Spec Delta

## Purpose

Keeps the shared PostgreSQL database's schema in step with the code: how schema changes are written, applied on
deploy and in tests, recorded per service and reported in logs.

## ADDED Requirements

### Requirement: A migration is one plain SQL file
Each schema change SHALL be a single SQL file, named by a unique version number and a description, holding the SQL
that applies the change and the SQL that undoes it. Applying a migration SHALL need no program code of its own.

#### Scenario: Adding a migration
- **WHEN** a developer creates a migration named `add-track-bpm`
- **THEN** one new SQL file appears in the back end's migrations folder, with an empty section for applying the change and one for undoing it, and no other file is created

#### Scenario: Two migrations with the same version
- **WHEN** two migration files in the folder carry the same version number
- **THEN** the check that runs with the back end's tests fails and names both files

### Requirement: Deploys apply pending migrations before the new version starts
Every deploy SHALL apply, in version order, each migration the database has not recorded, before the new version of
the service starts. Each migration SHALL be applied in a transaction, so a failing migration leaves no partial change.

#### Scenario: A deploy with one new migration
- **WHEN** a deploy contains one migration the database has not recorded
- **THEN** that migration is applied and recorded before the service starts, and the others are left alone

#### Scenario: A migration fails
- **WHEN** a migration's SQL fails partway through
- **THEN** none of that migration's changes remain, it is not recorded, the deploy stops, and the previous version of the service keeps running

#### Scenario: The database is still starting
- **WHEN** a deploy starts while the database is not yet accepting connections
- **THEN** the deploy waits for the database for a bounded time before applying migrations, and fails with a message saying so if it never becomes available

### Requirement: Migration logs name migrations, not their SQL
The output of applying migrations SHALL name each migration applied and its duration, and SHALL NOT contain the SQL
of any migration.

#### Scenario: Reading a deploy log
- **WHEN** a deploy applies two migrations
- **THEN** its log names both migrations and how long each took, and no statement from either file appears in it

### Requirement: Concurrent migration runs wait for each other
When two migration runs start against the same database at once, one SHALL wait until the other has finished, and
SHALL then apply only what is still pending. A run SHALL give up with an error after a bounded wait.

#### Scenario: Two deploys start together
- **WHEN** two deploys of the back end start migrating the same database at the same moment
- **THEN** each pending migration is applied once, and both deploys succeed

### Requirement: Each service keeps its own migration history
Each service that changes the shared database's schema SHALL record its migrations in a history table of its own, so
its migrations are numbered, applied and listed without regard to another service's.

#### Scenario: A second service adds migrations
- **WHEN** the analyser applies its own migrations to the database the back end uses
- **THEN** the back end's history is unchanged, and the back end's next deploy neither applies nor reports the analyser's migrations

### Requirement: An existing database adopts its earlier history
When the back end first migrates a database whose history the previous migration tool recorded, it SHALL record each
migration found there as already applied, without running it again. It SHALL refuse a database whose earlier history
lacks migrations that come before the newest one it recorded, and name them. It SHALL also refuse, naming them, entries
that match no migration, except those on a list of known stray entries in production's history. Each listed entry
SHALL either count as the migration it stands for or be skipped, and each skipped entry SHALL be named in the log.

#### Scenario: Production's first deploy after the switch
- **WHEN** the back end migrates a database whose earlier history lists all 204 migrations
- **THEN** the new history lists the same 204 as applied, no migration runs, and the schema is unchanged

#### Scenario: A database with a gap in its earlier history
- **WHEN** the earlier history lacks a migration older than the newest one it lists
- **THEN** migrating stops before any change, and the error names the missing migrations

#### Scenario: Production's stray history entries
- **WHEN** the earlier history also lists `20210227210535-add-job-runs-up.sql`, `20210227130031-add-beatport-watches-up.sql`
  and `20210619094315-init`, which name no migration
- **THEN** the two `-up.sql` entries count as `add-job-runs` and `add-beatport-watches`, `20210619094315-init` is
  skipped and named in the log, and adoption goes ahead

#### Scenario: An unknown entry in the earlier history
- **WHEN** the earlier history lists an entry that matches no migration and is not a known stray entry
- **THEN** migrating stops before any change, and the error names the entry

#### Scenario: A preview database behind production
- **WHEN** the earlier history lists the first 200 migrations, in order
- **THEN** those 200 are recorded as applied and the remaining 4 are applied

### Requirement: Tests start from a freshly migrated database
The back end's test setup SHALL start each run from an empty schema and apply every migration, so every test run
also proves that all migrations apply in order to an empty database.

#### Scenario: A migration that does not apply to an empty database
- **WHEN** a migration only works on a database that already has data or objects it does not create itself
- **THEN** the test setup fails before any test runs, naming that migration

### Requirement: Every migration can be undone
Each migration's undo section SHALL reverse its apply section, and a check SHALL prove it by undoing every migration,
newest first, on a migrated database and then applying them all again.

#### Scenario: A migration whose undo section is wrong
- **WHEN** a migration's undo section leaves an object behind or fails
- **THEN** the undo check fails and names that migration
