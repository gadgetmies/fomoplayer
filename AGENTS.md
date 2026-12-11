# Fomo Player: rules for agents

Every agent session in this repository follows these rules. When a rule points
to a document, read that document before doing that kind of work.

## Every change in its own worktree

Before the first edit of any change (code, docs, OpenSpec artifacts, design
docs, `.claude/` config), create a worktree on a new branch off `master` with
the same name, and record the change in project memory:

```bash
git worktree add ../fomoplayer-<change> -b <change> master
cd ../fomoplayer-<change> && yarn install
```

Write specs there and commit them first, then commit all work and verify it
there. The main checkout only receives `git merge --no-ff <change>`, run after
`master` has been merged into the branch and once the user agrees. Hooks in
`.claude/hooks/` block edits and commits in the main checkout. Agent-pipeline
runs in the cloud work on `change/<id>` instead (see the last section). For the
full lifecycle, cleanup and what the hooks block, read
[`docs/contributing-workflow.md`](docs/contributing-workflow.md).

## Commits and tests

Follow the `commit-and-test-discipline` skill before committing or running
tests. It lists this repo's test commands. It is installed on demand with
`npx skills add gadgetmies/agent-skills -s commit-and-test-discipline -g`, and
the `SessionStart` hook says when it is missing. In short: during the work, make
`wip:` checkpoints and run the relevant tests. At the merge boundary, make
atomic commits and get the full suite green. Documentation-only changes skip
the test run.

## Code is TypeScript

Write new code in TypeScript (`.ts`, `.tsx`), and run `yarn typecheck` before
committing. JavaScript stays only in the files CI lists in
`.github/scripts/no-new-javascript.test.js` (database migrations, the Safari
wrapper's page script and the CLI's two launcher scripts). Do not use `export default`
in `back`, `cli` or `shared`. When types show a bug, leave the behaviour as it is
and add a `// TODO(types):` comment. For the conversion rules and the pitfalls of
running TypeScript through `tsx`, read [`docs/typescript.md`](docs/typescript.md).

## UI changes

- **Reuse what the app already has.** Use the existing components
  (`GlobalSearchBar`, `MenuNavButton`, the `select-button` tab rows,
  `button-push_button` buttons, pills) and their states: a control that cannot
  be used is a real `<button>`/`<input>` with `disabled`, styled by the existing
  `:disabled` rules. Use the existing spacing, breakpoints and colours
  (`--top-bar-background-color`, `#131313` behind the player, the
  `#5996e4 → #b69afd` progress gradient), and match the nearest existing screen.
  If a convention cannot be followed, tell the user which one, why, and what you
  did instead.
- **Ship paired demo tests.** Add a `demo-test` and a `demo-preview` browser
  test under `packages/back/test/browser/` that differ only in how they set up
  state, and put both fenced blocks in the PR body. Follow the `demo-tests`
  skill (`.claude/skills/demo-tests/SKILL.md`).

## Front-end errors keep the page's state

An error on the front-end must not cost the user their place. Show it in the
error notice below the top bar and keep the app's state: every page part sits
in a `RecoverableBoundary` that draws the part again after a render error.
Report caught failures with `showErrorNotice` (`ErrorNoticeContext.ts`), not
`alert()` or a console log alone. Reload only when the state can no longer be
trusted, and then offer it (`offerReload: true`) instead of reloading by
itself. For the full rules and the test hooks, read
[`docs/front-end-errors.md`](docs/front-end-errors.md).

## Deployment URLs come from configuration

A hostname or URL that changes between deployments (production, preview,
self-hosted) is read from configuration, never written in source code. For
where each package reads it, and the exceptions (test fixtures, fixed
identifiers), read
[`docs/configuration-policy.md`](docs/configuration-policy.md).

## Database column names

The code uses `NATURAL JOIN` heavily, so every new table follows two rules:

1. A column that is not a foreign key starts with the table name:
   `user_notification_audio_sample_file_size`, not `file_size`.
2. A foreign-key column has exactly the name of the parent's primary-key
   column: `user_notification_audio_sample_id`, not `sample_id`.

Use the `user_notification_audio_sample*` and `store__track*` tables as models.

Schema changes are dbmate migrations: one SQL file in `packages/back/db/migrations/` with a `-- migrate:up` and a
`-- migrate:down` section, created with `yarn workspace fomoplayer_back migration:new <name>`. The down section
must undo the up section exactly. For the details, read
[`packages/back/README.md`](packages/back/README.md#database-migrations).

## Bandcamp previews are full tracks

On Bandcamp, a "preview" (in transforms, payloads and `tracks.previews`) streams
the whole track, and its `duration` and `end_ms` equal the track length. Treat
the preview window as the full track, so no 30-second skip logic. Mark a track
heard when playback starts, as `onPlay` in `packages/front/src/Preview.tsx`
does.

## Time-stretched audio as model input

Before time-stretched or pitch-shifted audio feeds embeddings, fingerprints or
training data, follow the `checking-stretch-engine-artefacts` skill. The engine
itself can move an embedding more than the tempo change does: Rubber Band R3 at
0.1 % tempo moves a Discogs-EffNet embedding about as much as a real 8 %
stretch. The measurements are in the Pitfalls section of
[`analyser/research/effnet-perception/README.md`](analyser/research/effnet-perception/README.md).

<!-- agent-pipeline:begin -->
## Agent pipeline

This repository is in the agent pipeline run from `gadgetmies/agent-kanban`.
Every agent session here follows these rules:

- Read `.agents/pipeline.yml` first. It names the spec adapter (how changes are
  explored, proposed, applied and archived here), the verification command to
  run before a pull request is ready, the quick subset to run after each task,
  and whether pull-request previews are required.
- State lives in GitHub, not in the session: the issue's labels say where the
  work is, the pull request holds the work, and the issue thread holds the
  conversation with the owner. Do not keep anything only in memory.
- Work on the branch `change/<id>` for the change you were given, never on the
  default branch. Commit and push after every completed task so a stopped
  session can be resumed from its last pushed task.
- When something blocks you, stop and exit non-zero with a one-line reason as
  the last line of output. Do not guess past a blocker.
- Summaries for the owner are in plain words: explain every abbreviation the
  first time, never cite a section or item by a bare label without saying what
  it is, put detail in collapsible blocks, name file paths, and end with a short
  numbered list of the points the owner must decide.
- Never create tokens, secrets, runners or account settings. List them as owner
  actions instead.
<!-- agent-pipeline:end -->
