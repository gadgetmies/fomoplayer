## ADDED Requirements

### Requirement: Source code MUST be TypeScript

Every source and test file of `back`, `front`, `browser-extension`, `cli` and
`shared` SHALL be a `.ts` or `.tsx` file, except the files `design.md` lists as
staying JavaScript (migrations, tool configuration, and the `shared` files the
web app's bundle loads at runtime).

#### Scenario: A new JavaScript source file is refused
- **WHEN** a change adds a `.js` file under `packages/back/routes`
- **THEN** the CI check for JavaScript sources fails and names the file

#### Scenario: Migrations stay JavaScript
- **WHEN** a change adds a migration under `packages/back/migrations`
- **THEN** the CI check for JavaScript sources passes

### Requirement: Every package MUST type-check in CI

`yarn typecheck` SHALL run `tsc --noEmit` for every package and SHALL fail on
any type error. CI SHALL run it on every pull request.

#### Scenario: A type error fails CI
- **WHEN** a pull request passes a number where a route expects a track id string
- **THEN** the type-check step fails and names the file and line

### Requirement: Domain types MUST be shared between packages

Types for the data that passes between packages (tracks, previews, stores,
artists, labels, carts, follows, users, notifications) SHALL be defined once in
`packages/shared/types` and imported by the packages that use them.

#### Scenario: A renamed field is found in every package
- **WHEN** a field of the shared track type is renamed
- **THEN** type-checking reports every use of the old name in the back end, the web app, the extension and the CLI

### Requirement: The conversion MUST NOT change behaviour

Converting a file SHALL keep its runtime behaviour, including the value
JavaScript callers get from `require`, API responses, SQL and UI output.

#### Scenario: Suites stay green through the conversion
- **WHEN** any conversion change is merged into the integration branch
- **THEN** the back-end API suite, the front-end Jest suite, the extension suite and the CLI suite pass as they did on the baseline

### Requirement: The back end MUST run TypeScript without a build step

The back end SHALL start, run its tests and run its scripts from `.ts` sources
through `tsx`, in development, test and production.

#### Scenario: Production starts from TypeScript sources
- **WHEN** the production container starts with `yarn start:prod`
- **THEN** the API serves requests from the `.ts` sources with no compiled output directory
