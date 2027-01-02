# Aperture — project instructions

Traps in this repo that typecheck cleanly and fail later. Each one cost a debug
cycle before it was written down.

## Every pull request adds a changelog line

Add one line to `CHANGELOG.md` under `## Unreleased`, in `### Added`,
`### Changed` or `### Fixed`. Write what a user notices, not the code, and
link the pull request. The `/changelog` page renders this file
(`src/lib/changelog.ts`), and `changelog.test.ts` fails on a wrong heading, a
dated entry without its pull request, or a link to another repository. On
merge day, move the Unreleased lines under that day's date.
The line itself is checked too: `scripts/check-changelog-line.mjs` runs on every
pull request (`.github/workflows/changelog-line.yml`) and fails a change to
`src/`, `server/`, `migrations/`, `public/` or a package's `src/` that has no
`CHANGELOG.md` line. A change nobody using Aperture could notice puts
`No changelog: <why>` on its own line in a commit message.

## Releasing a version

A release is one pull request and one tag. **Never publish withdrawn
v0.59.0** (including manual release links, backfill, Action builds or npm
tags from its historical target). Read [docs/release-withdrawal.md](docs/release-withdrawal.md)
for the reviewed record, its limits and remaining v0.60.0 preflight. The
next version is not prepared or approved yet.

For eligible releases:

1. In `CHANGELOG.md`, move the Unreleased lines under `## X.Y.Z - YYYY-MM-DD`
   (the merge day; if that day already has a heading, give it the version).
   Leave `## Unreleased` in place, empty.
2. `npm version X.Y.Z --no-git-tag-version`. `changelog.test.ts` fails while
   `package.json` and the newest version heading disagree.
3. In the same pull request, save the release notes as
   `docs/releases/X.Y.Z.md`: a short summary for people, then
   `npm run -s release-notes -- X.Y.Z` (every line from that heading down to
   the previous version). Keep them in this repository, not a scratch folder
   or another repository, so they are there when the release is published.
   `changelog.test.ts` fails while they are missing, have no summary, or no
   longer hold that version's changelog lines.
4. Once that pull request merges, `npm run release:publish` publishes all of
   it in one go, after showing what it will do and asking:
   - the GitHub release `vX.Y.Z` on that pull request's merge commit, with
     the notes from `docs/releases/X.Y.Z.md`;
   - a build of Agent Check and of Aperture Bot (below), each only when the
     release changed a file its bundle is made of, numbered after its newest
     release (`v1.26` → `v1.27`);
   - the tag `agent-check-vX.Y.Z` that publishes the npm package, when
     `packages/agent-check/package.json` has a version not tagged yet.
     It skips whatever is done already, so running it again finishes a release
     that stopped halfway, and a build already running is not started twice.
     `--dry-run` only shows the plan; `--yes` does not ask; a version
     (`-- 0.49.1`) picks one other than the newest. It needs the GitHub CLI
     signed in with the workflow scope (`gh auth login -s workflow`) and
     ignores `GITHUB_TOKEN`. To publish the release by hand instead,
     `npm run -s release-url -- X.Y.Z` prints GitHub's new-release form with
     everything filled in.
     Without a computer, the "Publish release" workflow
     (`.github/workflows/publish-release.yml`) runs the same command with
     `--all`, once the owner has set up the token its header describes.
5. Once it is published (and Agent Check or Aperture Bot after it, when the
   release changed what they bundle), run `npm run -s release:verify`. It
   fails when a version was skipped, a tag is on the wrong commit, the live
   site's `/api/health` is unhealthy or on a version older than the newest
   release (an hour after it, once the deploy has had time; set
   `APERTURE_SITE_URL` to check another deployment), an
   action's release is not on its build commit, `v1` is not on the newest
   release, or an action was built from Aperture code older than the live
   release. That last one only warns for the first six hours after the
   release, since the check also runs the moment it is published, before
   anyone can have rebuilt. It warns when merged releases are waiting to be
   published, naming each one oldest first, and fails on one skipped since the
   release before last. `npm run release:publish -- --all` publishes all of
   eligible versions in one go, oldest first (explicitly withdrawn versions
   are never backfilled): skipped ones without becoming the latest,
   and the builds and npm tag only from the newest, which has the older ones'
   code. The "Release check" workflow runs it every day
   too. Locally it reads through the GitHub CLI when that is signed in, like
   `release:publish`; otherwise, behind a proxy, give Node the proxy with
   `NODE_USE_ENV_PROXY=1`.
6. Once the site has deployed, open `/api/health` on it. It answers 200 with
   `"ok": true` when the database is reachable, every migration the release
   ships has run there and its key opens what was saved last, and names the
   `version` deployed; otherwise 503, with the problems in `problems`.
   `database.source` must be `neon` and `database.since` the date it always
   was: a new date is an empty new database, with every migration run.
   `npm run smoke -- <site URL>` checks the page too, along with the rest of
   the launch smoke. Then open an old project on it.

When something is wrong on the live site, `docs/live-site.md` says what to do.
A release that adds a migration, or that people cannot go back from, changes
its table of ways back in the same pull request. "Site watch"
(`scripts/site-watch.ts`) opens an issue when the site or its database does not
answer, when the database is a new one or when the site lacks its own files. It
asks to run every half hour, but GitHub can start it hours late.
`SITE_CLOSED` in `src/lib/site-closed.ts` closes the whole site. It is `false`
in this repository, always: only the host's own copy ever says `true`.

## Releasing Aperture Bot or Agent Check

Each is published from its own repository, `Hankaws/aperture-bot` and
`Hankaws/aperture-agent-check`, built from this one by that repository's
"Build from Aperture" workflow. `packages/aperture-bot/action/` and
`packages/agent-check/action/` hold copies of their `action.yml`, README and
workflows (`.github/workflows/`): the build copies `action.yml` and the README
over, but not the workflows, so a change to a workflow is made in both places.

Both workflows work the same way. The first job installs, builds and tests, and
may only read; the second runs nothing from a package, and commits, tags and
releases what the first left. Keep a step that runs anything installed out of
the second.

`npm run release:publish` (above) starts them when a release needs it. By hand:
once the change is merged here, run the repository's "Build from Aperture" with
`aperture-ref` set to `main` (or the merge commit) and `release` set to the
next version (`v1.8`). It builds, runs the smoke test, commits `dist/`, tags
that commit, publishes the release (title = tag, notes "Built from
Hankaws/aperture@<commit>"), and moves `v1` to it. When the build changes no
file (the Aperture change it was asked for is not in its bundle after all),
there is nothing to commit: the tag goes on the previous build commit, whose
message names the older Aperture commit. That is fine: the files are the same.
`release:verify` reads what a release was built from in its notes first, for
that reason (Agent Check v1.9 and Bot v1.21, on 2026-11-27). Nothing is left to
do by hand: never publish the release, push a tag or move `v1` yourself first.
The workflow refuses:

- a `release` that is not `vX.Y` or `vX.Y.Z` (`v.1.4` slipped through by hand on 2026-11-23);
- a `release` that exists or is not newer than the newest release;
- Aperture code older than Aperture's live release (v1.6 and v1.7 were first
  built from an old commit on 2026-11-24).

When an Aperture release ships a change that needs one of them, release it
first, so the release notes can link it.

## Code is formatted by Prettier, and CI checks it

`npm run format` writes the code (`.ts`, `.tsx`, `.mjs`, `.js`, `.css`) as
`.prettierrc` says, and `npm run format:check` (in CI and `npm run qa`) fails
on any that is not. Markdown, data JSON, YAML and HTML are left as written.
`.prettierignore` keeps the platform's files (`.grok/`, `AGENTS.md`,
`public/__grok/`, `server/`, `scripts/grok-pwa-*`) and generated ones out: never
format those. A test that reads source text must not depend on where a line
breaks: Prettier wraps a long `head: () => pageHead(…)` onto two lines.

## A mistake that bites twice becomes a check

`.aperture/checks.json` holds this repository's own project checks: the
editor's Project checks row, Agent Check on every pull request, and
`check_change` all read it. Each one is a rule written down below (the `@/`
import in a test file, a validator without a schema, an enum, the editor in the
landing page's download) as a pattern for one line, with the line it was made
to catch and what to write instead. When a mistake here costs a second round,
add a check for it rather than another paragraph, and run `npm test`: a test
holds every check to catching its own example. Keep a check narrow; one that
matches code the project needs is worse than none, which is why "`@/` in
`src/lib`" is not a check (208 lines use it, in modules no test reaches).

## Imports in `src/lib` that tests reach

`npm test` runs `src/**/*.test.ts` under bare node (`--experimental-strip-types`),
which does **not** resolve the `@/` alias — only the bundler does. A module a
test imports, directly or transitively, must use a relative path **with the
`.ts` extension**:

```ts
import { planById } from "../billing/plans.ts"; // resolves in both
import { planById } from "@/lib/billing/plans"; // typechecks, dies in tests
```

`tsc --noEmit` passes either way. `scripts/check-test-imports.test.mjs` (part
of `npm test`) walks the relative imports from every test and fails, naming
the module and the test that reaches it, when one of them has a runtime `@/`
import. It has bitten `plans.ts`, `preview-check.ts` and `run.server.ts`.

Type-only imports are erased, so `import type { X } from "@/lib/…"` is fine.

## TypeScript node's stripper does not support

Type stripping removes types; it does not transform syntax that emits code.
Parameter properties are the one that keeps appearing:

```ts
constructor(private readonly x: T) {}        // fails at runtime
constructor(x: T) { this.x = x; }            // fine
```

Same class of problem: `enum`, decorators, namespaces.

## An aborted signal does not fire again

`signal.addEventListener("abort", …)` on a signal that is already aborted never
fires. A run started after a lazy `import()` (the compiler, sucrase) can be
superseded while that import loads, and then run in full anyway, publishing a
stale result. Check `signal.aborted` before starting work, as `execute` in
`runner/browser.ts` and `typecheckChange` in `tsc.ts` do, and again before
publishing a result.

## Build output is not committed

`.vercel/` is in `.gitignore`: the repository is open source, and 40 MB of
generated files in it helped nobody. `npm run build` is `vite build` **plus**
`copy-pglite-assets` **plus** `db:migrate`; running `vite build` alone produces
an output tree with the pglite wasm assets missing.

`scripts/check-tracked-files.test.mjs` (part of `npm test`) fails when git tracks
`.vercel/`, any `node_modules`, or a symlink to an absolute path, and when
`.gitignore` stops ignoring `node_modules` as a symlink.

Grok App Builder's own publish used to deploy the committed `.vercel/output`.
It no longer can. If an export from Grok puts build output back, remove it
again rather than route around the ignore rule.

## Sign-in off: one anonymous user per browser, one shared spending pool

With `VITE_AUTH_ENABLED=false`, `requireUserId` gives each browser its own
`visitor:<uuid>` id from an HttpOnly `aperture_visitor` cookie
(`src/lib/auth/visitor.ts`). Saved files, the thread, settings and the
visitor's own API keys are theirs alone. The `/app` route's `beforeLoad`
issues the cookie first, so the editor's parallel first requests share one id.

Anything the operator pays for is charged to one shared row, `dev-user`, via
`spendOwnerId`: the plan, hosted turns, Tab, session caps and sandbox runs.
In billing, `loadAccount` merges your own row (keys, model choice) with the
payer's row (plan, counters). A new place that reads the plan or a usage
counter must go through `spendOwnerId`. Otherwise clearing cookies hands out a
fresh allowance and the demo's cost has no bound.

Verified by hand, with two browsers against the dev server:

- B never sees A's applied edit, thread or model choice.
- A's work comes back from the server after `localStorage` is cleared.
- Clearing the cookie makes a new visitor.
- A setting the plan changes it for B.

The agent's verify runs use Vercel Sandbox through `@vercel/sandbox`
(`src/lib/sandbox/vercel.server.ts`). A deployment opts in with
`APERTURE_SANDBOX=vercel-oidc` (signs in with the Vercel project's own OIDC
identity; no stored token), or sets `VERCEL_SANDBOX_TOKEN`, `VERCEL_TEAM_ID`
and `VERCEL_PROJECT_ID` off Vercel. Merely running on Vercel is not an opt-in.
`GET /api/sandbox-check` runs one real, billed sandbox end to end; it is a 404
unless `APERTURE_SANDBOX_CHECK=1`.

## Editor layout: resizable groups mount in the browser only

Every resizable split in the editor (`react-resizable-panels`) goes through
`usePanelLayout` in `src/lib/use-panel-layout.ts`, which saves dragged sizes
and hands them back as the Group's `defaultLayout`. Layout prefs (which panels
show, where the preview docks, swapped sidebars) live in `ui-store.ts`, parsed
by the tested `src/lib/layout-prefs.ts`. Two library behaviours shape this:

- It throws ("Panel constraints not found") if panels are reordered in the
  commit they first mount. So the workspace Group mounts after hydration, in
  the saved order; later swaps reorder in place, which keeps panel state.
- `setLayout` during the first commit updates its state without re-rendering
  the panels, then ignores the same layout set again. Use `defaultLayout` at
  mount, not an early `setLayout`.

## Replay model: the whole product with no API key

`APERTURE_MODEL=replay` makes every Composer run play back a recorded one
(`src/lib/agent/replay.ts`) instead of calling a model: reads, plan, staged
diffs, the loop's own verify step, apply. Use it for product work, end-to-end
tests and demos. The UI labels it "Replay model" and it costs nothing.

- Tapes cover the harbor-api demo's three known bugs; anything else gets a
  list of what is recorded. Add a tape by recording its `search` strings
  against `DEMO_FILES` exactly; `replay.test.ts` fails if one stops applying.
- harbor-api's `npm test` is Vitest, with one failing test per known bug
  (`tests/store.test.ts`, `tests/tasks.test.ts`). `runner.test.ts` checks that
  each tape's fix makes exactly its own test pass and leaves the other two
  failing as before. Keep that true when adding a bug or a tape: the demo's
  answers depend on it.
- The engine decides from what this turn has already done (tool calls and
  their results), never by counting steps, so loop nudges and verify
  failures don't derail it.
- A cleanly staged edit ends a build turn (`editTurnStop` in `cost.ts`), so
  nothing a tape does after its edits ever runs. A tape ticks its plan off in
  the same round as its edits; otherwise the recap reads the plan as untouched.
  `replay.test.ts` checks this with `runTurn(…, { settle: true })`, which ends
  the turn the way the loop does.
- It never claims tests passed: every result it states comes from a real run
  of the tests.
- Tab refuses in replay rather than paste prose. Inline edits (Ctrl/⌘K)
  answer only with a recorded fix (`replayInline`, `inlineFix`): the ask must
  be a fix and the selection must hold every code line a fix tape removes.
  Anything else gets `REPLAY_INLINE_ERROR`, which names the lines that work.
  The bad-change tape (`again`) is never an inline answer. Inline runs go
  through the `runAgent` server function, whose `agentCallerMiddleware` lets
  signed-out visitors through on replay the same way `/api/agent` does.
- The public demo host (`aperturesais.grok.me`, or `APERTURE_PUBLIC_DEMO=1`)
  replays too, except for a signed-in person who saved a key or endpoint for
  the model they picked: they get that model, and Tab, on their own bill. The
  one rule is `answersFromReplay` in `src/lib/agent/own-model.ts`, used by the
  server (`resolveModel`, `resolveTabModel`) and by the editor's labels.
  `APERTURE_MODEL=replay` replays for everyone, key or not.
- After an Apply on the replay demo, Composer shows a card (`DemoNext`):
  that run was recorded, on a sample project. What runs on a visitor's own code is Aperture Bot and
  Agent Check in their GitHub Actions, so the card links there. It stays
  dismissed per browser.
- Signed out, a replay deployment still runs Composer: `/api/agent` asks
  `agentCaller` (`public-demo.server.ts`), which lets a signed-out request
  through only when replay is on, as a visitor id from the `aperture_visitor`
  cookie (set on the response when missing). These runs record no billing,
  may not use an external agent, and share a `demo` rate limit on top of each
  visitor's `composer` one. Anything else signed out is still a 401.
- Try it: `npm run demo`, which sets that and `VITE_AUTH_ENABLED=false`.

## Check results on every staged change

The review strip shows five checks for whatever is staged: **Parses**,
**Imports resolve**, **Types**, **Preview renders**, **Tests**. The rows come
from `changeChecks` in `src/lib/workspace/checks.ts` (pure and tested). A check
that did not run reads "not run" with the reason and never counts as a pass.

- **Parses** is Lezer first (`scriptIssues` in `syntax-check.ts`): fast, and
  in the browser where the compiler is not. Lezer lags TypeScript, so a few
  valid forms are rewritten for it on the same line (string-named
  `declare module`, `typeof import("x")`, an arrow function's `x is T`
  predicate) and empty JSX expressions are filled. Whatever it still flags,
  TypeScript's own parser decides wherever it is loaded (`ts-parse.ts`, a
  `ParseCheck`): `staticChangeChecks` (Agent Check, the MCP check, the
  benchmark) passes it; the agent loop's host loads it on the first edit
  Lezer flags (`LoopHost.parser`, so the server only pays for the compiler
  then), or, on a model on the person's own machine, asks the tab's compiler
  worker about each flagged edit's text (`LoopHost.parseAsync`, `tsParse` in
  `tsc.ts`, a `parse` question that leaves the worker's project alone;
  `parse-host.ts` turns either into the tools' `loadParse`); and a finished tsc run carries each file's parse errors (`parse` on
  the done outcome, from `getSyntacticDiagnostics`) for the check strip and
  the margin, which is why the editor now runs tsc on a file Lezer flags.
  Only the editor's Apply gate (`previewNotesForEdit` in the store, which is
  synchronous) is Lezer alone.
- **Imports resolve** is `importIssues` in `module-graph.ts`. It reads
  `import`, `export … from`, dynamic `import()` and `require("…")` of a
  string. A require's names are never judged (what `module.exports` holds
  cannot be listed), and a require inside `try` is skipped entirely: an
  optional dependency or a local config that may not exist is the usual
  reason for the `try`. Anything it cannot be sure of stays silent.
- **Types** is `typeIssues` in `type-check.ts`, run on changed TypeScript files
  that parse. It is not `tsc`: it reports only errors it can prove from the
  file's text (a literal against a primitive annotation, a returned literal, an
  argument count against a function declared in the same file, a name that is
  not declared, imported or a known global). Do not describe a pass as "the
  types check" in user-facing copy without saying it is this light check.
- **Preview renders** renders the _staged_ page in a hidden
  `sandbox="allow-scripts"` frame (`renderProbeDocument` in `design-mode.ts`).
  The live preview shows applied files, so its errors say nothing about the
  change. Scripts run only when the preview's Scripts toggle is on. Resource
  errors are ignored because relative URLs never load in a srcdoc frame.
- **Tests** is the agent's own verify run (`VerifyReport` on the message). The
  run only happens when the request carries a `userId`, since runs are counted
  per account. `/api/agent` passes it to the main loop and to every worker. If
  a route drops it, every change reads "Running is not available for this
  request."
- When the sandbox did not run, **Tests** comes from the browser test runner
  (`src/lib/runner/`). It runs `npm run test` in the tab, free, against the
  staged files. `plan.ts` reads the script and supports `node [flags] files`,
  `node --test [globs]`, `tsx`, `vitest` and `jest`. `config.ts` accepts a
  Vitest or Jest config only when every key in it is one the runner honours;
  an unknown key refuses. `bundle.ts` strips TypeScript with sucrase and
  resolves every import up front. `runtime.ts` provides `node:assert`,
  `node:test`, `node:path`, `node:util` and `process`. For Vitest and Jest
  runs, `runtime-framework.ts` adds the test API, `expect`, mocks and fake
  timers. Anything else (npm packages, `node:http`, jsdom, snapshots) reports
  "not run" with the reason; it never counts as a failure.
- In a Vitest or Jest run, `jest.mock` / `vi.mock` calls are hoisted by
  sucrase's `jest` transform. A top-level `vi.mock(` is rewritten to
  `jest.mock(` first, and the runtime points the global `jest` at `vi`. A
  module that imports something the browser cannot run compiles to a stub.
  The stub marks the whole run unsupported only if it is loaded, because a
  test that mocks the module never loads it.
- The code runs in a Worker inside a hidden `sandbox="allow-scripts"` frame
  whose CSP blocks all network, so agent-written code cannot call this app's
  API as the user. A run that passes 10 s is ended by removing the frame.
  `runner.test.ts` and `frameworks.test.ts` run the same bundles in a Node
  `vm` context: keep new runtime behaviour covered there.
- A failure is re-run against the applied files. If it failed the same way
  before, it shows amber ("Already failing before this change") and is not
  blamed on the change. A new failure on a fresh Composer change goes back to
  Composer once (`shouldAutoFix`); the message's `autoFixed` flag stops a second
  attempt.
- The agent loop works on applied files plus staged edits. A follow-up that
  edited the applied text instead would drop the change it follows up on.
- The agent's own `run_script` goes to the browser when it can
  (`agent/browser-handoff.ts`). Server instances share no memory, so the loop
  cannot wait mid-run for the tab. Instead the tab sends `browserRuns` with
  each Composer request, and `canHandOff` checks the script with
  `planBrowserRun`. The tool then answers that the run happens when the turn
  ends. The result carries `browserRun`, and the loop skips its own verify
  run. `run.ts` (`continueWithBrowserRun`) runs the script against the staged
  edits, re-runs a failure on the applied files to spot one that was already
  there, and sends the output as the next turn. That turn counts
  `browserRuns.used`: at `MAX_BROWSER_RUNS` (3) the tool falls back to the
  sandbox. A script the tab could not run goes in `browserRuns.unsupported`,
  so it is not handed off again.
  - Not while planning, and never for crew workers, whose results merge into
    one reply.
  - A handed-off message is marked `autoFixed`, so the automatic test fix
    does not answer the same run twice.
  - The report turn drops edits and a plan it returns unchanged
    (`withoutUnchanged`), and skips the recap when it changed nothing.
  - When the agent itself just ran the verify script in the sandbox on the
    same edits, the verify step reuses that run instead of paying for a
    second one.
  - The replay model calls `run_script("test")` after staging a fix when the
    turn goes on (an edit's own check is red, so it did not settle). It
    answers the report turn from `parseContinuation`, repeating what the run
    said, pass or fail.
  - "Was it already failing" compares the two runs test by test
    (`runner/compare.ts`, using each run's `failures`), not by the first error
    line. With several failing tests, a fix for one changes the first error
    line, which must not blame the change for the rest. The report turn names
    the tests the edits fixed ("Now passing").
  - The server's own run is judged more strictly (`sandbox/old-failures.ts`).
    After a failure the loop runs the script once more on the applied project,
    without any waiting edit (one run a script and turn, from the same
    allowance). Old only: `verify.preexisting`, amber, no fix prompt.
    - Only the complete report of a direct `node --test`, `vitest run` or `jest`
      script counts as proof, and only when each failed assertion is the same in
      both runs, with its place, plain values and stack. Mocha, `tsc`, ESLint and
      cut-off output stay red, and cost no second run.
    - Vitest 2 to 5 and Jest 29 and 30 are read in `sandbox/test-reports.ts`,
      which refuses every line it does not know. Its tests run on real output,
      kept in `test-reports.samples.txt`. Support for a new version starts with
      a sample of what it prints, without a terminal and with `CI=1`.
    - So do edits outside ordinary source files (tests, config, scripts,
      `package.json`), scripts that need an approval, and a script that a
      loaded skill asks for.
    - An old failure the task is about goes back to the agent, and stays red
      until it passes.
  - The report turn and the automatic fix are sent with `automatic: true`.
    The chat shows them as "Automatic", not "You".
- `runScript` returns `ran`. A run that never executed (no sandbox, no
  allowance, the sandbox would not start) is reported as not run. It is never
  handed to the agent as a failure to fix. A real failure gets one fix attempt.
  The fix gets one re-run, and only if the edits actually changed.

## The landing page must not download the editor

Every route is code-split, `/app` included. The editor is most of the client
code: with `/app` unsplit (a `splitBehavior` exception in `vite.config.ts`, or
`codeSplitGroupings: []` on the route), every page downloaded about 1.7 MB of
JavaScript; split, the landing page needs about 0.5 MB. `scripts/e2e-demo.mjs`
fails above 800 KB, so do not bring either setting back.

The root shell also keeps app-only chrome off the first paint: `SiteBotChrome`
in `__root.tsx` loads the chat heads and summonable bot with a dynamic import
after mount, and `PreviewHostBridge` loads the zod installer only when the
page is actually framed. Do not statically import `bot-bubbles`, `summon`, or
`lib/preview-host-bridge` from `__root.tsx`.

## Server function inputs are schemas

Every `createServerFn` takes its input through a zod schema in
`src/lib/security/inputs.ts`, never `.validator((input: T) => input)`: a
TypeScript type says what the editor sends, not what reaches the endpoint. The
agent request is a loose object, so a new `AgentInput` field passes through
before its schema line exists; give it one anyway.

## Server functions have a limit, and what an account keeps has an end

A server function that asks another server, starts work or adds a row begins
with `overLimit` (`src/lib/security/rate-limit.ts`). `authMiddleware` counts all
of one person's calls together too (`overAllCalls`), on this server copy only, so
it costs no trip to the database. `server-fn-limits.test.ts` reads the source: a
new POST function without a limit, or one that does not ask who is calling, fails
until it is named there with the reason.

What one account keeps ends somewhere: its projects and their size
(`src/lib/projects/limits.ts`), its background jobs (`src/lib/jobs/retention.ts`),
`MAX_TEAMS`, `MAX_CHATS`, `MAX_BOTS`. Something new that a person can add without
end gets a number as well, and a message that says how to make room.

What ends by itself goes in `removeExpired` (`src/lib/housekeeping.ts`): it runs
for every account, at most once a day per server copy, when somebody opens the
editor and with the schedule timer. A page only cleans up for the person who opens
it. How long each is kept is on the privacy page; keep the two in step.

## Themes and the editor's colours

`cursor` and `claude` are the dark themes, `light` the light one, `system`
follows the OS (`src/lib/appearance.ts`; the head script `THEME_BOOT_SCRIPT`
applies the same choice before React loads, and `appearance.test.ts` checks
the two agree). The editor and syntax colours are CSS variables (`ED` and
`SYN` in `src/lib/editor/theme.ts`) that fall back to the dark hex values, so
a theme recolours the editor by setting `--ed-*` and `--syn-*`; the light block
in `styles.css` does. Use `ED`/`SYN`, not `EDITOR`/`SYNTAX`, in editor styles,
or that colour stays dark in the light theme. Text colours clear 4.5:1 on the
surfaces they sit on; check a new one before adding it.

## What the site counts

Six anonymous counts a day, and nothing else (`src/lib/event-counts.ts`,
`migrations/0024_event_counts.sql`): the home page's glance at a result opened,
"What a result looks like" opened on /check, a real pull request checked after
an example in the same tab, "Check every new change" (or "Send this to the
person who can") pressed on a real result after an example, and a checked
result passed on (its picture shared, saved or copied, its link copied, or
Post it on X), and a passed-on link opened (`/check?...&from=share`, which
/check counts and then drops from the address). The page sends each at most once per tab
(`src/lib/count-once.ts`), and nothing when the browser sends Do Not Track or
Global Privacy Control. The server adds one to the day's row and keeps no
address, account or cookie; its rate limit is one key for everyone together
(`count`), so no address is used even there. `/api/counts` shows the last 30
days and the follow-through (real checks after an example, per example opened);
/proof's "Does the example help?" (`src/components/site/example-counts.tsx`)
reads it in the browser. Rows are kept `KEEP_DAYS` (a year): `countEvent`
deletes older days at most once a day per server copy. The accessibility
audit (`npm run audit:a11y`) opens both examples first when the server is on
this computer, so CI judges /proof's chart and table; it never does that on a
real site.
A new event goes in `EVENTS` and on the privacy page's "What is counted", or not
at all.

## The accessibility audit

`npm run audit:a11y` (`scripts/a11y-audit.mjs`, rules in `scripts/a11y-rules.mjs`)
opens the home page, /check (and its example result, opened) and a check's result, /chat, every Settings tab,
sign-in, the editor tour, privacy, terms, the docs, pricing, the changelog,
/proof, the scoreboard, the benchmark, security, the editor with the demo, the
Bots page's three tabs (and its Team tab as a visitor) and a team bot's chat, in
the dark and light themes, on a laptop, a phone and a phone on its
side, and fails any page view that breaks WCAG 2.2 AA as axe checks it, shows
text under 12px, has an icon or status dot under 3:1 against its background
(WCAG 1.4.11, which axe does not check), or scrolls sideways. Run it against a
dev server after a change to colours, sizes or layout. CI runs it too (the
`a11y` job in `ci.yml`) against the production build with sign-in on and a test
account, which is how it catches what only a site with no model shows, such as
the editor's "add your key" line:

    npm run audit:a11y -- http://127.0.0.1:8080 --sign-in email:password

`--sign-in` (or `APERTURE_A11Y_SIGN_IN`) takes a password account the server
knows, such as one in `APERTURE_TEST_PASSWORD_ACCOUNTS`; without it, pages that
need sign-in are skipped and the report says so. `--only editor,check` narrows
it. Text that is small on purpose (the home page's pictures of the editor, marked
`data-a11y-illustration`, and the marks inside code) is listed in
`SMALL_TEXT_ALLOWED`; add to it only for the same reason.

It also opens each menu listed in `OVERLAYS` (the site search and Pages menu, the
chat's + menu, the account menu, the editor's Open project menu, command palette,
Find in file, rename box and refactor menu at every size, Composer's mode and + menus, and on a
phone the Code actions button's menu and what it opens: Find in file, the command
palette, the rename box and the refactor menu, and the same menu from the selection
bar's Code actions chip) and fails one that
does not open, sits partly off screen or under something else, stays open on
Escape, or leaves focus nowhere after Escape; what is inside it is held to the
same rules as a page. The editor must offer "Try the demo" only when it
opens empty: an account with a project open has none to offer. A new menu or dialog goes in `OVERLAYS`, with a
`data-` attribute on it if it has no stable selector. On a phone the editor shows
one pane at a time, so an entry's `pane` names the tab to choose first (the Code
tab, or Composer's), and a line named in `at` is scrolled to when it is not on
screen; `at.select` then selects that many characters, for what shows only with a
selection. `open` can list buttons to click in turn, such as Code actions and then
an item in its menu. The rename box and refactor
menu wait for the editor's TypeScript, which loads in a production build; on a dev server in a
git worktree whose `node_modules` is a link, it may not load, and those rows then
fail.

A real team bot needs GitHub, so the audit's team bot chat is
`/test/team-chat`: the real chat with a made-up bot. It is served only on a test
site (`isTestSite` in `src/lib/test-site.api.ts`: the test password accounts on,
so no `DATABASE_URL` and a loopback `BETTER_AUTH_URL`) and is not found anywhere
else. Asking it something shows the chat's "Connect GitHub first" notice.
A check's result needs GitHub too, so on a test site `/check?pr=example/harbor-api/pull/12`
gets a recorded result (`src/lib/github/public-check-sample.ts`) with a red row,
an amber one and the map of files; anywhere else that link is read from GitHub
like any other. /check also shows that result itself, folded under "What a result
looks like", with nothing on it linking to GitHub. A page with `open` in `PAGES`
has that clicked first, and one with `ready` is judged only once that selector
shows, and fails if it never does.

## End to end in CI

`scripts/e2e-demo.mjs` runs the replay demo in Chromium against a production
build (CI job "end to end (replay demo)"): landing size and console, plan →
editing the plan → Build it → recap → the agent board → checks → Apply →
Revert, a type error's
margin dot and F7, and the phone layout.

F8 belongs to review hunks (ide-shell's window handler); F7 to check
problems inside the editor (`src/lib/editor/marks.ts`). Don't bind either key
to anything else. Locally:
`VITE_AUTH_ENABLED=false npm run build`, then `APERTURE_MODEL=replay
VITE_AUTH_ENABLED=false npm run preview -- --port 8095`, then
`node scripts/e2e-demo.mjs http://127.0.0.1:8095`.

`scripts/smoke-visitor.mjs` (`npm run smoke`, CI job "launch smoke (signed-in
visitor)") covers what only the signed-in site does, on a build with sign-in
on: every public page on a laptop and a phone with a clean console, sign-up,
Composer replaying on the public demo host (posed with `x-forwarded-host:
aperturesais.grok.me`) until a signed-in person saves an endpoint of their own,
which then answers, the server refusing a forced paid plan, the project
opening on a second device, and Composer off the demo host asking for the
visitor's own key. It serves the build itself on port 8096 with
`BETTER_AUTH_URL` set to that URL (Better Auth rejects origins it does not
know) and a decoy `XAI_API_KEY`, so it proves a key in the server's
environment is never spent on a visitor. Locally: `npm run build && npm run
smoke`. Which file is open is not saved with the project, so a second device
opens on the README; the test opens `src/store.ts` itself.

## The benchmark must stay true

`src/lib/bench/` runs the cases in `cases.ts` through the editor's own
`changeChecks`, with the real compiler and the browser's test runner run in
Node, and `/benchmark` shows `results.json`. `bench.test.ts` recomputes the
results and fails when they differ: a change to any check that changes what is
caught means running `npm run bench` and committing the new `results.json`, so
the page never claims more than the checks do. Add a case when a check learns
something new, and keep the cases it misses: they are part of the claim.

## The agent has a benchmark too

`npm run bench:agent` (`src/lib/bench/agent/`) puts twelve small jobs through
the real loop, a plan turn and then a build turn, and grades the files it
leaves: tests the agent never sees, the project's own tests, and the static
checks. CI runs it and fails when a task stops finishing, takes another model
call, or the prompts grow by more than a tenth. After an intended change run it
with `-- --update`, commit `baseline.json`, and say why in the pull request.

- **It is a scripted model** (`scripted.ts`), so it is free and repeatable, and
  it measures the loop, not a model. Each script stumbles the way models do (a
  search that does not match, a failing test, a repeated read) and goes on only
  when the loop said what it had to (`when`). Never quote its score as how good
  the agent is.
- **A new task** needs a `solution` and a believable `wrong` answer;
  `tasks.test.ts` requires the grader to accept one and refuse the other.
- **A real model costs money**: `--real <provider> --max-usd <n>` with the key in
  `APERTURE_BENCH_KEY`. It is refused in CI and without a limit, which it keeps
  at list prices (`paidModel` in `drive.ts`). Ask the owner for the amount first.
- **Code a model wrote runs in a process of its own** (`executeApart` in
  `grade.ts`): no environment, and no files but the runner. It could still reach
  the network, which Node 22 cannot refuse.

## Types is real tsc, in a worker

`tsc-core.ts` runs the compiler on an in-memory project (tested in Node with
the real `typescript` package); `tsc.worker.ts` runs it off the main thread,
loading each standard-library file as its own chunk (`worker.format: "es"` in
`vite.config.ts` makes that possible: an IIFE worker inlines all 99 of them).
`tsc.ts` is the client: it checks the changed files and their direct importers,
before and after the change, and `checks.ts` turns that into the Types row
(new errors red, old ones amber). Packages, Node and test-runner globals, and
implicit `any` are not reported: the editor has no `node_modules`, so they
would fail every project. The compiler is warmed when a Composer turn starts
(`warmTypecheck` in `run.ts`). The light check (`type-check.ts`) still runs in
the agent's own turn on the server and stands in when tsc cannot run.

The same worker answers the editor (`ts-service.ts`, TypeScript's language
service on the same options, libraries and shim): hover a name for its type
and docs, F12 or Ctrl/⌘+click to go to its definition (`ts-intel.ts`, after
`gotoImport` so an import path still opens its file). `tsc.ts` sends the
project's TypeScript files only when the store's `files` object changes, and
each question carries the open file's text. The first question loads the
compiler, so the hover says "Loading TypeScript…" until it answers.

F2 renames (`rename` in `ts-service.ts`, `RenameBox`): every use in the
project, started from the declaration when F2 is on an import, so the name
changes everywhere instead of gaining an alias. `applyRename` refuses when a
file no longer holds the name where it was found, and the box refuses files
with a staged change; it writes like Replace, as one step for Undo. Comments,
strings and docs keep the old name. Completions (`completions`) come from the
language service in TypeScript files once it has answered once; until then
the word list (`workspace-complete.ts`) answers, and after that it steps
aside there (`tsCompletesHere`) so the two lists never mix.

The open file's errors are underlined as you type (`problems` in
`ts-service.ts`, a CodeMirror `linter` in `ts-intel.ts`, 600 ms after typing
stops) and counted in the status bar (`typeErrors` in the UI store). Opening a
file never downloads the compiler: the linter waits until someone types in the
editor or the compiler is already loaded for another question.
While TypeScript is live on a file, its underlines replace the light check's
line marks there (`lintMarks` in `code-pane.tsx`); a staged change keeps them,
since the check strip speaks for it.

Quick fixes: `problems` carries TypeScript's code fixes for the first 20
problems (`fixesFor`), shown as buttons on the underline's hover and in the
problems list (Ctrl/⌘+., `openLintPanel`). `applyQuickFix` (`quick-fix.ts`)
writes one with Undo, and refuses when a file changed since the fix was
worked out or holds a staged change. Fixes that create a
file are left out. An added import follows the project's own style
(`importsKeepExtension`: `./store.ts` when most relative imports keep the
extension). Shift+F12 (`references`) lists every place a name is declared or
used in the sidebar's References view (`references-panel.tsx`).

The editor is one CodeMirror view for every file, and Ctrl+Z belongs to a file.
`showFile` (`src/lib/editor/file-history.ts`) takes the history out before
another file's text goes in, then puts that file's own back while its text is
still the one it was left with. A plain dispatch there would make the switch
something Ctrl+Z takes back: it wrote one file's text into another, and saved
it. `fileKey` (`session.ts`) says which file a path is. A rename keeps it
(`moveFile`, and `moved` in the checkpoint when the rename is undone); opening
another project or the saved copy (`opened` in the store) starts new ones.

## The agent loop runs in two places

`src/lib/agent/loop.ts` is the loop, with no server imports: what it needs from
where it runs comes in a `LoopHost` (model calls, a sandbox script runner, MCP
tools). `loop.server.ts` passes the server's; `local-run.ts` passes a model
client for Ollama or LM Studio on `localhost` (`local-model.ts`) and the tab's
compiler for the TypeScript tools (`askCode`, below) and for the parser's
second opinion on an edit (`parseAsync`), and runs the loop in the browser tab when the model source is `local`.
Keep `loop.ts` free of `*.server` imports, `process`, and Node built-ins, or the
browser build breaks or ships server code. The local model's address lives in
the browser's storage (`aperture-local-model`); the server refuses the `local`
source (`LOCAL_RUNS_IN_BROWSER`) for anything it would have to run itself.
`local-model.ts` only accepts loopback addresses, so the page cannot be used
to probe the network.

## The agent asks TypeScript

`find_references`, `find_symbol`, `rename_symbol` and `move_file` (`tools.ts`) and the recap's
"Elsewhere:" line (`verify.ts`) use the editor's language service
(`ts-service.ts`) through `src/lib/agent/code-intel.ts`. The loop asks a
`CodeQuestion` (`references`, `rename`, `symbols`, `move`, or `elsewhere` for
the recap's names, all in one message) and `answerCode` answers it from a service; where the
service lives is the host's:

- In the process, from `LoopHost.language`: the server (`loop.server.ts`,
  library files from `ts-libs.server.ts`, shared with `check_change`) and the
  bot (`packages/aperture-bot/src/model.ts`, library files from Agent Check's
  `libReader`). `askInProcess` loads the compiler on the first question.
- In the tab's compiler worker, from `LoopHost.askCode`: a run on a model on the
  person's own machine (`local-run.ts` passes `askCode` from `tsc.ts`). The
  worker answers on the editor's service, so the compiler is downloaded once;
  the agent's files differ from the editor's only in what the run staged, so
  switching between them re-reads just those files. Keep the compiler off the
  main thread: a project's references can take seconds.

A host with neither gets "TypeScript is not available here" from the tools,
and the recap uses text search.

- The service is made once per run and loaded on first use: the first
  `find_references`/`find_symbol`/`rename_symbol`, or the recap of a turn whose edits touch a
  TypeScript file. It sees the whole project as sent (`fileMap`), with what the
  run has staged since; the prompt's capped `files` would miss or clip files.
- The model names a symbol by `path` + `name` (+ optional `line`), not an
  offset: `nameOffsets` tries the declaration first, then every whole-word
  match, and the service answers only on a real reference, so a match in a
  comment is skipped.
- `rename_symbol` has `propose_edit`'s locks and confidence rule, and its
  result starts "Edit staged" so `editTurnStop` counts it.
- In the recap, a name still in its file gets its uses by `file:line`; a name
  gone from its file is checked in the files that mention it, and only lines
  with an error naming it count ("is gone but still used in"). Past
  `MAX_GONE_FILES`, or when the compiler cannot say, it is text search as before.

## The Refactor menu

Ctrl/⌘+Shift+R (`ts-intel.ts`) asks the worker for `refactors` at the
selection and opens `refactor-menu.tsx`; picking one asks `refactor` for its
edits and writes them with `applyRefactor` (`quick-fix.ts`): one checkpoint
covering edited and created files, so Undo also removes a file "Move to a new
file" made, and the name TypeScript invented is selected via `setReveal`. Only
actions TypeScript lists as applicable at that range are applied: asked for
one that is not, `getEditsForRefactor` throws a Debug failure, which
`refactorEdits` turns into null. Refactors pass `allowTextChangesInNewFiles`,
without which "Move to a new file" is never offered.

## The check strip: verdict, rows, and the phone's Apply bar

Above the diff, `review-strip.tsx`'s `VerdictBar` says the verdict first
(`checkVerdict` in `verdict.ts`) with the one Apply; under it,
`check-results.tsx` lists one row per check (`CheckRowItem`): label and its
detail, a red or amber row's reason in full. Each row keeps `data-check`,
`data-status` and the spoken `aria-label` ("Types: passed. …"), which
`scripts/e2e-demo.mjs` and `scripts/demo-clip.mjs` read.

- On a phone (below 768px) rows that passed or could not run hide until
  "Show all N checks" (`data-all` on the list's wrapper, a Tailwind group
  variant), and `VerdictBar` portals `ApplyDock` into the slot `CodeChrome`
  puts under the code (`ApplyDockContext`, `apply-dock.ts`). The top Apply
  hides there and the top headline turns `sr-only`, so the page has one
  visible Apply and one status. The slot is `md:hidden`, so wider screens
  keep the Apply beside the diff.
- `/app`'s workspace is the page's `<main>`, with an `sr-only` `<h1>` naming
  the project.

## Go to symbol

A Ctrl/⌘+P query that starts with `#` (`command-palette.tsx`) searches
declarations instead of files: `useSymbolSearch` asks the worker `symbols`
120 ms after typing pauses, which answers `TsService.symbols`
(`getNavigateToItems`, the project's own files only, at most `MAX_SYMBOLS`).
A hit opens its file and `setReveal`s the name. It is not on Ctrl/⌘+T on
purpose: browsers do not let a page take that key (new tab).

## Renaming and moving a file

The pencil on a file's row in the tree opens `RenameFileDialog`
(`overlays.tsx`, state `renamePath` in `ui-store.ts`); the whole path is
editable, so a new folder in it moves the file. `renameFile`
(`src/lib/workspace/rename-file.ts`) checks the path (`moveTarget` in
`file-move.ts`: inside the workspace, not taken, not a secret file), then, for
a TypeScript file, asks the worker for `fileRename`: TypeScript's
`getEditsForFileRename`, which edits every importer (re-exports included) and
the moved file's own relative imports, in the project's import style
(`.ts` extensions kept). It refuses when the file or an importer has a staged
change, or when the code changed while TypeScript worked; otherwise it moves
the file with the store's `moveFile` (tabs, pins and the recent list follow)
and writes the edits (`movedTexts`), one step for Undo over the old path, the
new path and the importers. Undo puts all of it back.

- Only TypeScript files get their imports updated: the worker holds only
  those, so moving a `.css` or `.json` file leaves its imports as they were.
  When TypeScript cannot answer, the file still moves and the toast says the
  imports were not updated, and why.
- Path-based settings (`.aperture/rules/*.md` globs, hooks) are not rewritten.
- A folder row has the same pencil (on phones, which have no hover, it shows
  on an opened folder, as a file's shows on the selected one); the dialog sees no file at the path and
  calls `renameFolder` (`rename-file.ts`). `folderTarget` checks the path
  (not taken, not inside itself), the worker asks TypeScript for the
  folder's `fileRename` (`fileRenameEdits` takes a folder with files in it;
  the worker leaves the project as sent rather than add the folder as a
  file), and `movedFolderTexts` puts every file under its new path with the
  edits to imports into and out of it. Imports between files inside the
  folder are not touched. One checkpoint covers the old paths, the new ones
  and the importers, so Undo puts all of it back.

The agent moves a file with `move_file`, which stages what the tree's Rename
writes instead of writing it: `planMove` (`code-intel.ts`, the `move`
question) gives the moved file under its new path and every importer fixed,
and the tool stages those as edits plus one for the old path with
`deleted: true` (`ProposedEdit`). A non-TypeScript file, or a host without
the compiler, moves with nothing else changed and the tool says so. `from`
may be a folder (a path with no file but files under it): `folderTarget`
checks the path, `planMove` asks for the folder's edits and lays them out
with `movedFolderTexts` as the tree's folder Rename does, and the tool stages
one removal per old path, so the whole folder is one change that
`needsTheRest` keeps together. At most `MAX_MOVED_FILES` (40) files move in
one call.

- `deleted` is the only way a staged edit removes a file; `move_file` and
  `delete_file` set it. `delete_file` stages one removal and answers with
  the files that still import it (`importersOf`, now in `module-graph.ts`),
  so the agent fixes them in the same change. The editor's checks add those
  importers too (`importersOfRemoved` in `checks.ts`: Parses, Imports and
  tsc look at them though their text is unchanged, as Agent Check already
  did), so a removal that breaks an import holds Apply, and the recap names
  them first under "Elsewhere:". Whatever reads staged edits must honour it: the
  overlay (`mergeEdits` in `preview-check.ts`, which the checks, tsc and the
  verify id use) drops the path, `applyOne` calls `deleteFile`, the loop's
  `mergeEdits` drops a file created and moved on in the same run, saving
  (`persist.ts`) and the server's guard keep it, `fit.ts` asks about a removed
  file changed since, and the bot removes the file (`draftOf` gives null;
  `commitFiles` adds with `-A`; `diffOf` marks only files that are there, so
  git shows a rename).
- A staged new file (a move's new path, or `propose_edit` with an empty
  search on a path that is not there) is applied like any edit and labelled
  "new file"; Apply all checks each file among the rest of the change, so an
  import of a new path resolves. `propose_edit` refuses secrets files
  (`isSecretPath`), and the lessons file keeps its own one-bullet rule.
- A change that only works whole is applied whole: `needsTheRest`
  (`preview-check.ts`) refuses one file's own Apply ("Apply only this", the
  diff card's Apply, and `applyEdit` itself) when applying it alone breaks
  an import the rest of the pending change puts right, either its own (a
  move's importer, a test of a new file) or another file's (a move's removed
  half, a rename's declaring file). The button is disabled with that reason.
  Breakage the rest of the change does not fix is left to the checks.
- The test-tampering rule pairs a removed test file with a mutually unique
  evidence-linked destination (`movedTests`), never an unrelated new file.
  Exact retained declaration signatures provide structural move evidence,
  not semantic equivalence. Missing declarations remain red, even if the
  destination adds unrelated cases; each exact moved declaration credits at
  most one removal.
- The diff card and the review strip mark the two halves "removed" and
  "new file", and the recap lists the old path as removed.

Deleting from the tree goes through `deleteFileWithUndo`
(`src/lib/workspace/delete-file.ts`): the store's `deleteFile` as one step,
then a toast with Undo (which reopens the tab if it was open). It refuses a
file with a staged change. `deleteFile` alone keeps nothing for Undo: call it
directly only for files Aperture manages itself.

## Undo takes out one change

A checkpoint is one step for Undo: what a reply applied, or a direct change
(a replace, a rename, a quick fix, a delete, a design session), which goes
through the store's `changeFiles`. It has each file as it was `before` and as
the change `left` it, and so has a commit, for Revert. `takeBack`
(`src/lib/workspace/take-back.ts`) merges that change out of the file as it is
now: what was typed or applied since stays. Where something newer is in the
way, nothing is written. `undoChange` (`undo.ts`), which every Undo button
calls, names it and offers Undo anyway; Revert only names it.

- A step is gone once it is undone, and `withoutWrites` takes it out of what
  the later ones were made on.
- The reply's edits wait again (`waitAgain` in `edits.ts`). Apply gives back
  exactly what was there before the undo.
- `savedStep` (`persist.ts`) saves `left` as `true` or as the changed lines: a
  second copy of every file would fill the browser's storage. A step saved by
  0.54.8 or before has none, and its files are put back whole.

## The editor tour

`src/components/site/editor-features.ts` lists the editor's TypeScript help
with its keys; the landing page's Editor section (`landing/editor-story.tsx`,
the keys in `LANDING_KEYS`) and `/editor` both read it, so add a feature there
and to the editor's own help (`overlays.tsx`) together. The tour's screenshots
in `public/editor/` come from `scripts/editor-shots.mjs` on the demo project;
run it again when the editor's look changes.

## Parameter hints and Organize Imports

`ts-intel.ts` keeps the hint in a `StateField` shown with `showTooltip`,
anchored where the call's arguments start (`SignatureHelp.start`). Typing
`(`, `,` or `<` asks the worker (`signature`) at once; while a hint is up, any
edit or move asks again after 120 ms, and an answer of null closes it. Like
completions, typing never waits on the compiler's download: until it is loaded
the ask only starts it (Ctrl/⌘+Shift+Space does wait). Organize Imports
(Shift+Alt+O) asks `organize`, which returns `FileChange[]` (empty when the
file would not change: TypeScript rewrites the block even then, so
`organizeImports` compares the whole file) and applies them through
`applyQuickFix`, so it gets one checkpoint and Undo like a quick fix.

## The Problems panel

`problems-panel.tsx` is a sidebar view (`sidebarView: "problems"`, opened by
`openProblems`: Ctrl/⌘+Shift+M, the file sidebar's button, or the status bar's
count). It asks the tsc worker a `project` question (`tsProjectProblems`), which
answers `service.projectProblems()`: every root file's diagnostics, without
quick fixes (those cost a call per problem; the editor works them out for the
open file). It asks only while open, again 700 ms after the files stop
changing. `MAX_PROJECT_PROBLEMS` caps the list; the counts stay whole.
`diagnosticsOf` in `ts-service.ts` drops `missingPackageTypes` exactly as
`checkProject` does, so the panel, the underlines and the Types check agree.

- **Fix all.** For each file, `projectProblems` asks `getCodeFixesAtPosition`
  once per error code that turns up twice or more (and that TypeScript has
  fixes for, `getSupportedCodeFixes`), at most `MAX_FIX_ALL_LOOKUPS` per answer,
  and lists the actions with a `fixId` as `fixAll` ("Add all missing imports",
  with how many problems it covers). The button asks the worker `fixAll`
  (`fixAllEdits`: `getCombinedCodeFix` on the file; null when it would make a
  file) and writes it with `applyQuickFix`: one checkpoint, Undo on the toast.

## Runs and the agent board

A run is a request and every turn that answers it. `submitAgent` stamps each
turn's `runId` with `runIdFor` (`src/lib/workspace/board.ts`): Build it joins
the plan's run; the editor's own turns (`automatic`) and turns kept to a copy
join the run they answer; other follow-ups (Iterate, Fix this) join the latest
run only while it still has a staged change; anything else starts a run.
Chats saved before runs had ids are grouped by `groupRuns`. A new place that
adds chat messages must set `runId` too, or the message joins whatever run came
before it.

Changes that wait apart from each other are on copies (`copies.ts`): the edits
carry a `copyId`, and one copy is on screen. Applying it leaves the others
waiting. `keepSet` says which go with it: another answer to the same task
(`RunCopy.task`), and a change that has nothing left to put in beside the one
that is applied. When in doubt it stays: a change too many costs a click, one
too few costs work. `dropNote` names what goes, and has to be on screen
wherever Apply is. The commit keeps what went (`rejectedIds`), so that Undo and
Revert bring it back. The next change's button is where Apply was a moment ago,
so a button that decides about a change asks `pressedAgain` first: a double
click is not meant for the one nobody has read. A control that names a task (the
bot's card, a sidebar row) acts only while that task's copy is on screen.

A change made apart from the chat (a finished job, a background run, a pasted
patch) finds its place with `place` (`src/lib/workspace/bring-in.ts`), and not
while the agent works. Of the edits that wait for one file on a copy only the
last is applied, so `besideWaiting` (`edits.ts`) puts the new one on top of the
one that waits. It gets its own copy where both changed the same lines, where
two copies are open, and where the one that waits answers a task with others.

A change that waits is kept in its run's messages, so what drops messages
leaves those runs: Clear chat (`clearedChat`), which also leaves the run at
work, and the save in this browser (`savedChat`: the newest 40 messages).

A note on a change (from a review, or about a hidden value) is read above the
verdict, in `review-notes.tsx`. While one is open, or a line is to be chosen,
`checkVerdict` says that instead of "Safe to apply" (`open`).

The board (`agent-board.tsx`, Ctrl/Cmd+J) stores nothing: it reads the chat
and the jobs the Composer panel loaded (`ui-store.boardJobs`).

## Background runs

`background.ts` holds the state and the rules (pure, tested);
`background-runner.ts` runs them in the tab. A run is a fresh Composer turn
(`agentPayload(..., { files: snapshot, fresh: true, phase: "skip" })`)
streamed through `openAgentStream`, the same path `submitAgent` uses, so every
model source works. It never touches the thread, `agentRunning` or the open
files.

- `checkInBackground` runs the strip's checks without the strip. The page
  render needs the editor, so the Preview row says it renders when opened.
- A red result gets the one automatic fix (not under replay).
- The agent works on a redacted copy of the files. `turn` puts the hidden values
  back (`restoreRedacted`) before anything is checked or staged. Each goes to
  its own place, found by the text around it and the name before it (`putBack`
  in `hidden-values.ts`), also after the file moved (`movedFrom` on the edit).
  An edit that would still write `[redacted]` (`losesValue`) or takes a hidden
  value out (`takesValue`) gets a note, and a note holds up Apply. Once the
  person drops or keeps lines, `notesLeft` works out which notes still hold. The
  agent is told the rule wherever it is shown a hidden value (`REDACTED_RULE`).
- `openBackgroundRun` stages the edits as the run made them (`editsToOpen`).
  `fit.ts` puts them on the current files, as it does any waiting change, and
  asks where the person changed the same lines. The change goes where `place`
  puts it, and the user and assistant messages get their own `runId`. The
  attempts of a Best of 3 are alternatives: each is on its own copy, with the
  group's id as the `task`.
- Runs are saved in `localStorage` (`aperture-background-runs`) per workspace
  name; one that was working when the page closed is restored as stopped.

The server jobs in `src/lib/jobs` remain for external agents (ACP) only.

## Server jobs outlive their request

`startJob` answers at once and the job runs on. On Vercel a function may be
frozen once it has answered, so the job is registered with `waitUntil`
(`keepAlive` in `src/lib/jobs/keep-alive.server.ts`). It takes `waitUntil`
from the request, which nitro's Vercel entry sets, or from Vercel's global
request context. It is still bound by the function's time limit.

Another server can finish a job. `journaledHost` (`src/lib/agent/journal.ts`)
saves what every model call, script run and read returned
(`src/lib/jobs/steps.ts`) and plays it back later, so the loop itself must stay
deterministic: anything new it asks of the outside goes through `LoopHost` and
gets a step. `holdsClaim` also marks the job as alive. After
`ABANDONED_SECONDS` without a mark, `recoverAbandonedJobs` queues it again, or
fails it when it may not be continued (an outside agent, or too many tries).
Every write by a worker must match its `job_claimed_at`. A running job with no
mark was claimed by an older version and fails after `JOB_STALE_MINUTES`.

A job's `payload` is the project it was given. The write that makes a job `done`
clears it. A failed or stopped job keeps it, because Retry starts from it.

A job is sent the change that waits when it is queued, and its edits hold that
change too. By the time it is opened that one may be applied, rejected or changed
again, so `jobEdits` (`results.server.ts`) keeps with each edit which change it
was `given`, and only what the job did itself goes on top of what waits now.

## What is sent to GitHub

A send includes `.aperture/lessons.md` unless the person leaves it out.
The PR checks push always leaves it out, so lessons never block or ride along
with a CI fix. After a send, `stampsAfterSend` updates only what was sent;
re-stamping every file would mark a held-back file as already in the
repository. Aperture Bot reads that file from the default branch before it
checks out a pull request. The notes are not rules, and a note saved for
every project is not in the file.

## Pull request checks

`githubChecks` reads a commit's check runs and commit statuses; for at most
three failed checks it adds failure annotations and the end of the Actions
job log (`ci.ts` parses and trims, with tests built from real GitHub
responses). The job log is fetched from the redirect GitHub gives, only on
`*.actions.githubusercontent.com` or `*.blob.core.windows.net`, without the
token. The status bar badge (`pr-checks.tsx`) polls every 30 seconds only
while checks run and the tab is visible. "Fix with Composer" is refused while
a change is staged or local edits are unpushed, so the fix starts from what CI
ran. Nothing in this loop runs without a click.

## Runtime evidence for a fix

`runner/stack.ts` turns what a run saw into evidence an agent can act on.

- **Tests.** The runtime records the first five failures in full (`details`:
  message and stack). `bundle.ts` returns `lines`, where each module's code
  starts in the bundle. `mapStack` reads a stack line back as file:line;
  sucrase keeps line numbers, and the worker's one-line prelude is the offset.
- **Pages.** Scripts are inlined with `data-from`, so `mapDocLine` maps a
  document line to the script file. The page's own inline code maps to
  nothing rather than to a shifted line.
- **Fix prompt.** `CheckRow.evidence` carries it. `lookPrompt` sends every red
  row and their evidence (`LOOK_EVIDENCE_LIMIT`); amber rows send none. "Send
  back" uses the same prompt through `checkHint.prompt`.
- **Live preview.** Errors in the live preview go into every Composer turn as
  `AgentInput.runtime`.

Verified in Chromium: an error in an inlined script maps to the exact line and
function.

## Hooks and rules for some files

`hooks.ts` parses `.aperture/hooks.json`; `hook-runner.ts` runs a hook with
the browser test runner (`runTestsInBrowser(files, { script })`), so a hook has
the runner's limits and is "not run", never a pass, when it needs a real Node.

- **Stage hooks** are rows in `changeChecks` (`hookRow`, id `hook:<id>`).
  They are judged like the tests: a failure the applied files already have is
  amber. `useStageHooks` in `check-results.tsx` reads the hooks from the
  _applied_ `hooks.json`, never the staged one, so a change cannot disable
  its own judge.
- **Save hooks** run on Ctrl/Cmd+S (`runSaveHooks` in `hooks-badge.tsx`) and
  show in the status bar.
- **Scoped rules.** `.aperture/rules/*.md` (`scoped-rules.ts`) reach the agent
  through `RuleLoader` in `loop.ts`. Rules for the files the turn starts on
  (the active file, the selection, `@` mentions, focus paths and pending
  edits) go into the system prompt. A rule for a file the agent reaches later
  is appended to that `read_file` or `propose_edit` result, once. The paths
  given go back on the message as `rules`.

Each rule is cut at `RULE_LIMIT.chars`. Past the total budget, a whole rule is
left out, so a later rule is never cut off halfway. The project-wide rules file (`findRules`: `.aperture.md`,
`AGENTS.md`…) is unchanged and still goes into every turn.

## Tests are globbed

`npm test` takes `"scripts/**/*.test.mjs" "src/**/*.test.ts" "packages/*/src/**/*.test.ts"`,
in double quotes: see "Linux, macOS and Windows". Do not reintroduce
a hardcoded file list — one previously hid 167 tests behind a `&&`
short-circuit, and new test files were silently never run.

One process runs both suites, so a failure in either is reported and neither is
skipped.

## Linux, macOS and Windows

The `other-systems` job in `.github/workflows/ci.yml` runs setup, the tests, Agent Check, the
production build and the demo on Windows and macOS. What had broken there, so what to write instead:

- **npm runs a script in `cmd.exe` on Windows.** There `'` is an ordinary character and
  `NAME=value command` starts nothing. Quote with `"`, and give variables to
  `scripts/with-app-env.mjs`, which takes `NAME=value` words before the command.
- **`npm`, `npx` and installed commands are `.cmd` files**, which only a shell starts:
  `shell: process.platform === "win32"`. Put a path with spaces in quotes, but never a bare `npm`:
  in quotes it looks for its own files in the current folder.
- **A link to a folder** is made with the type `"junction"`. A symbolic link needs a right on
  Windows that most people do not have.
- **git answers with `/`, `path.join` with `\`**, and one folder can have two names: a short one on
  Windows (`RUNNER~1`), and a link on macOS (`/var` is `/private/var`). Bring paths to one form
  before comparing them, and say a file's name as the repository has it.
- **"Was this file started, or imported?"** is `isMainModule` from `scripts/with-app-env.mjs`
  (in a `.ts` script, `import.meta.url === pathToFileURL(process.argv[1]).href`), not a string
  built from `process.argv[1]`.
- **Text is checked out with `\n`** (`.gitattributes`), so a test may compare a file's lines.

## Verification that CI cannot do

CI runs typecheck, lint and test. The typecheck covers `scripts/*.ts` too
(`tsconfig.scripts.json`): Node runs them with types stripped, so a missing
import there was once found only by a release dry run. Some guarantees are not reachable that way and
were checked by hand; if you change the code beneath them, re-check the same way:

- **Workspace sync** — that a stale-revision write touches zero rows was proven
  by running the migration and the conditional update against PGLite directly.
- **Persistence end to end** — that work survives cleared site data was proven by
  driving a browser: edit, "Saved", clear storage, reload.
- **The preview Scripts toggle** — security-relevant, verified by clicking it.
- **Who may frame the deployed app** — `vite.config.ts` gives Vercel a route
  sending `Content-Security-Policy: frame-ancestors` for the app itself and
  Grok's origins, with `continue: true` (a header `routeRule` would end
  routing before the server function), and `nosniff` with it. `vite preview`
  does not run Vercel's routes, so check it on a deployment: the app still
  shows in Grok, and `.vercel/output/config.json` lists the route first. A new
  origin that must frame the app is added there.
- **`src/lib/sandbox/vercel.server.ts` has never run at all.** Its request shapes
  come from API docs, not from a successful call.

Unit tests and a green typecheck have repeatedly passed over real bugs in this
repo: a sync that never persisted its revision, a hash taken before seeding
rather than after, an adapter nobody has exercised. Run the thing.

## Aperture as an MCP server

`POST /api/mcp` (`src/routes/api/mcp.ts`) is an MCP server with one tool,
`check_change`: the project's files plus a change in, the editor's verdicts
out. `src/lib/mcp-server/protocol.ts` is the JSON-RPC (stateless Streamable
HTTP, JSON answers, no sessions, no SDK); `check.server.ts` runs the checks;
`tokens*.ts` are the agent tokens made in Settings → Agents.

- **It never runs code.** Parses, Imports resolve, Types (tsc before and
  after) and the tests row's tampering rule, all static, all from
  `src/lib/workspace/static-checks.ts`, which the benchmark uses too. Running
  tests here would mean running a stranger's code in this process
  (`node:vm` is not a sandbox), so the tests row always says "not run".
  `protocol.test.ts` puts every benchmark case through `check_change` and
  requires the editor's parse, imports and types verdicts.
- **Tokens, never cookies.** An agent token (`apt_` + 32 random bytes) is
  shown once and stored as a SHA-256 (`agent_tokens`, migration 0011). The
  route reads only `Authorization: Bearer`, refuses a foreign `Origin`, and
  answers 401 otherwise, so another site cannot drive it with a visitor's
  session. Five tokens per account; deleting the account deletes them.
- **One-click install.** `installLinks` in `agent-setup.ts` builds Add to
  Cursor (`cursor://anysphere.cursor-deeplink/mcp/install?name=…&config=<base64
JSON>`) and Add to VS Code (`vscode:mcp/install?<url-encoded JSON>`), shown
  only right after a token is made, since that is the only time it is known.
  Never Cursor's https install page: the token would go to cursor.com in the URL.
- **Discovery is open.** `initialize`, `notifications/initialized`, `ping`,
  `tools/list` (and `prompts/list`/`resources/list`, which answer "Method not
  found") need no token, so registries such as Smithery can list the tool.
  They answer from constants and never read an account. Any other method,
  `tools/call` above all, needs a token: `OPEN_METHODS` and `needsToken` in
  `protocol.ts`. A batch is judged whole, so without a token a batch holding
  one `tools/call` is a 401 and nothing in it runs.
- **Limits.** 20 `tools/call` a minute per account (`agentChecks`), 160
  files and 2.5 MB per check, 200 KB per file, paths relative with no `..`.
- **TypeScript ships unbundled.** Bundled into the server's ES modules the
  compiler crashes on load (it reads `__filename`), so `vite.config.ts`
  passes `traceDeps: ["typescript"]` to nitro and `typescript` is a runtime
  dependency. Its library files come through `import.meta.glob`, as in the
  browser's tsc worker. A build that drops either one fails the smoke test.
- **No deletes yet.** A change is new and changed files; the editor's edits
  have no deletion either.
- **`/agents` must stay true.** Its worked example is `EXAMPLE` in
  `src/lib/mcp-server/example.ts`; `example.test.ts` runs the real checks on
  it and requires `EXAMPLE.answer` word for word, and `protocol.test.ts`
  holds the benchmark count to `AGENT_STOPS`. Change what `check_change`
  says and those fail until the page says it too. The setup snippets come
  from `src/components/site/agent-setup.ts`, shared with Settings → Agents.

## Aperture Agent Check (the GitHub Action)

`packages/agent-check/` is a command-line tool and GitHub Action that runs
the editor's checks on a pull request. It is published from its own repo
(`Hankaws/aperture-agent-check`, which needs `action.yml` at its root);
`packages/agent-check/action/` holds that repo's `action.yml`, README and
workflows, and the source stays here (see "Releasing Aperture Bot or Agent
Check").

- **Same checks.** `staticChangeChecks` from `src/lib/workspace/static-checks.ts`,
  given the pull request's files: `git.ts` reads the base (`git merge-base`,
  `git ls-tree`, one `git cat-file --batch`) and the working tree;
  `project.ts` keeps JS, TS, JSON, HTML and CSS under 20,000 files / 200 MB
  and reports "not checked" above that, never a pass.
- **Deleted files** are handled in `staticChangeChecks` (`deleted`): files
  that imported one are checked again, and a deleted test file counts as
  deleting its tests.
- **Tests run for real** (`tests.ts`): `npm run <test-script>` in the
  checkout, or the project's `test-command` in its `test-directory` (inputs,
  flags, or `tests` in `.aperture/checks.json` read from the base, so a pull
  request cannot swap the command). Unset, `detect.ts` picks the command in
  a fixed order (root script with the package manager, turbo/nx/workspaces,
  uv/tox/pytest, cargo, go), only with a tool on the runner. A run that times
  out is amber unless the base finishes in the same limit. Aperture Bot's
  `testRunner` still runs a script only. When it fails, the base runs in a `git worktree` that borrows
  `node_modules`, and a failure the base shares is amber. That runs the
  pull request's code, so the README says `pull_request`, never
  `pull_request_target`.
- **The install is checked** (`Install` in `installed.ts`): packages that
  `package.json` declares and that are not in `node_modules` (here or hoisted
  up to the repository root) make Tests amber, never a skip, and Types then
  runs as with no install. Tests is red for it only when the change edits
  what gets installed (`Install.changedInputs`: a lockfile, `.npmrc`, or
  package.json's packages, in the project's folders, above or below them),
  so the base's install is not the one failing. Agent Check installs nothing itself.
- **Installed types.** With `node_modules` present (`installed.ts`), the
  compiler reads the packages' real `.d.ts` files and keeps the project's
  `types` and `noImplicitAny` (`compilerOptions(…, { installed: true })`).
  Without them the editor's loose typing would report artifacts: on this
  repo, 55 errors that `tsc` does not have; with them, 0. The editor, the
  benchmark and `check_change` never pass `installed`.
- **The generated workflow** is read-only, uses `pull_request`, opts out of
  persistent checkout credentials, and leaves comments off. Test execution is
  not a sandbox; keep writable tokens and secrets outside PR code-running jobs.
- **The legacy comment** (`comment.ts`, `comment: true`) is for trusted
  workflows only. The action snapshots verified same-repository PR eligibility
  before executing project code; forks and other events skip comments without
  changing check results. A posted comment is updated in place only when it
  starts with the marker and a bot or someone of the repository wrote it.
- **Reporting** (`report.ts`): red rows become `::error` workflow commands
  (annotations on the pull request's lines), the run summary gets the rows
  and everything red, and `verdict` is written to `GITHUB_OUTPUT`. Amber
  rows are not annotated: they mark lines the change did not touch.
- **The bundle** (`npm run build:agent-check`, rolldown) is one CommonJS
  file with TypeScript inside and its `lib.*.d.ts` beside it: CommonJS
  because the compiler reads `__filename` when it loads.
  `packages/agent-check/smoke.mjs` runs a built bundle the way the action
  does; CI runs it, then runs the bundle on the pull request itself.
- **The README's numbers** are held to `results.json` and `AGENT_STOPS`
  by `packages/agent-check/src/readme.test.ts`.
- **`/agent-check` must stay true.** Its run is `RUN_EXAMPLE` in
  `packages/agent-check/src/run-example.ts` (the action repo's `example/`
  project plus one change); `run-example.test.ts` runs the real tool on it,
  tests included, and requires the headline, rows and annotation word for
  word. It also requires the README's `uses:` line to be `ACTION_USES` and
  every input in `action/action.yml` to appear on the page. Change what
  the tool prints, or add an input, and it fails until the page follows.
- **The tests' environment** (`testEnv`) is the one a `run:` step has: what
  GitHub hands only to an action stays out (`stepEnv`: its inputs, the token
  among them, and the runner's cache and artifacts). `NODE_TEST_CONTEXT` is
  dropped too: run from a `node --test` runner, a project's own `node --test`
  would otherwise report to that runner and its failures would be lost.
- **`testRunner`** (an option of `check`) replaces running the tests on
  this machine. Aperture Bot passes its sandbox; the Action never sets it.

## Aperture Bot

`packages/aperture-bot/` is a coding bot for GitHub: a maintainer comments
`/aperture <task>` on an issue or pull request, the editor's agent makes the
change, and Agent Check judges it before anything is published. It is a
command line (`aperture-bot run --task "…"`, `main.ts`) and a GitHub Action
(`action.ts`, published from its own repo like Agent Check; `action/` holds
that repo's `action.yml`, README and workflows), and the site's Bot
page (`/bot`).

- **The same agent.** `runLoop` from `src/lib/agent/loop.ts` with a runner
  `LoopHost` (`model.ts`): one plan turn, then build turns with the plan
  approved. The bot's rules ride in `standing` (`BOT_RULES` in `run.ts`).
  `propose_edit` creates a file from an empty search here as in the editor;
  the bot still refuses to write workflows, secrets and lockfiles
  (`refusedReason`).
- **Every model call is the plain `complete`**, counted by `Budget`: the
  providers' `usage` is read in `src/lib/agent/usage.ts`. The budget is
  checked before each call, so a run stops at the call that would start past
  `--max-tokens`, never mid-call.
- **Code the agent wrote never runs next to a secret** (`sandbox.ts`). Tests
  run on a copy of the project without `.git` or `node_modules`: in Docker
  with `--network none`, four plain variables, the packages mounted
  read-only and the image `mirror.gcr.io/library/node:22-slim` (Docker Hub's
  image without its pull limits; a busy registry is retried, then the same
  image comes from Docker Hub); or, with `--sandbox none` for local tries,
  here with only PATH and HOME. The checkout is never written by a test: the
  copy keeps links as links. The tests see the change as it would be written,
  with the real values (`draftOf`), and not the agent's redacted copy.
  `npm ci` runs without the action's inputs.
- **The final word is Agent Check** (`check` with the sandbox as
  `testRunner`), against the commit the run started from. A red result goes
  back to the agent with the report, for at most `--rounds` checks; still
  red, the run says nothing should be published.
- **Never written** (`refusedReason` in `files.ts`): `.github/`, secrets
  files, lockfiles, `node_modules`, `.git`, paths outside the project and what
  git ignores. The pull request and every reply name what was refused.
- **Held** (`draftOf` in `files.ts`): an edit the agent can make another way
  goes back to it with the reason, and Agent Check gets a red row for it ("Not
  written"). It would write `[redacted]` or take a hidden value out, goes
  through a link, or lands on something the agent was not shown. Nobody reads
  a note here, so one that is still held after the last round is refused.
- **What it reads** (`loadWorkingFiles`): the tracked files, and a link only
  when it ends at another of them. Those over the limits are named to the agent
  (`leftOut`). A thread is read as GitHub shows it (`shownText` in
  `src/lib/bot/shown-text.ts`, in the site's chat too): whoever asks the bot to
  work on an issue has not seen an HTML comment or a character without a look.
- **The Action** (`action.ts`): only a new comment that starts with the
  trigger is a command (`event.ts`; `/aperture`, not `@aperture`, which would
  notify whoever owns that username), and only from someone the API says can
  write. It reacts 👀, checks out a same-repo pull request's branch, installs
  with `npm ci --ignore-scripts`, pulls the sandbox image, and runs the task
  with the thread as context (`context.ts`). Clear: a commit by "Aperture
  Bot" of exactly the files written, then a branch `aperture/<n>-<slug>` and
  a pull request saying `Fixes #n`, or a push to the pull request's branch.
  Anything else: a reply with what is red and the diff, nothing pushed. On a
  fork's pull request it runs nothing and says why. Every wording is in
  `replies.ts`, tested as text.
- **Three ways to ask** (`event.ts`): a comment starting with the trigger,
  the `label` input's label added to an issue (whoever added it must be able
  to write; there is no comment to react to), and the workflow's schedule or
  a manual run, which does the `scheduled` input's job (`jobs.ts`). `fix-ci`
  reads the default branch's failed checks and statuses (a run still going,
  like the bot's own, is not a failure) and turns them into the task;
  `look-over` (`look.ts`) changes nothing: it reads CI, the open issues and
  pull requests, makes one model call without tools, and posts a short note
  and at most three suggestions (`kind: "look"`, `note`, `next`); any other
  text is the task. A job reports on its own tracking issue, found again by
  title, and a job that changes code does nothing when the branch is green
  or a pull request for that issue (`aperture/<n>-…`) is still open. There is no
  permission gate on the schedule: whoever can change the workflow can write.
- **One comment per run.** Once work starts the Action posts "on it" with the
  run's link and edits that comment at each step (`onProgress` in `runTask`,
  awaited so the edit is out before Agent Check blocks the event loop), then
  edits it into the reply. Every comment the bot writes ends with
  `<!-- aperture-bot {…} -->`: `src/lib/bot/summary.ts` writes and reads it,
  for both the bot and the page. `<` and `>` are escaped in the JSON, so no
  text ends the HTML comment early.
- **The Bot page** (`src/routes/bot.tsx`, `src/components/bot/`,
  `src/lib/github/bot.ts`) only uses GitHub, with the token on the account
  (`bot-github.server.ts`, loaded inside handlers so nothing server-only
  reaches the browser). Asking is posting the `/aperture` comment, so the
  workflow's write-access gate still decides. Tasks are read back from the
  repo's issue comments (`src/lib/bot/tasks.ts`, pure and tested): a
  summary is believed only on a comment GitHub says a bot wrote, and only
  github.com links in it are kept. It polls every 10 seconds while a task
  moves, every minute otherwise, never in a hidden tab. Set up reads the
  workflow, the secret it names and "Allow GitHub Actions to create and
  approve pull requests" (the last two only for admins), and can open a pull
  request adding `.github/workflows/aperture-bot.yml`, pinned to `v1` once
  that tag exists and to `main` until then.
- **Standing jobs on the page** (`jobs-card.tsx`, `setBotJobs`): the setup
  reads the jobs back from the workflow (`workflowUse`), and a change opens a
  pull request that rewrites `.github/workflows/aperture-bot.yml` with
  `withJobs`, which keeps every other line of the bot step's `with:` as it
  was. A workflow elsewhere is shown, not edited. `${{` is stripped from a
  scheduled task, since Actions would read it as an expression. Tasks a label
  or the schedule started have no asking comment: the bot's summary carries
  `via`, `by` and `task`, and `tasksFrom` reads them from its comment alone.
- **Its own GitHub identity** (`identity-card.tsx`, `setBotApp`,
  `src/lib/bot/app-manifest.ts`): the page prefills GitHub's "new app from a
  manifest" form (a private app, no webhook, only the bot's permissions) and
  ignores the code GitHub sends back, so the app's private key is generated
  on GitHub and only ever lives in the repository's secret. `withJobs(…, app)`
  adds `actions/create-github-app-token` with `APERTURE_BOT_APP_ID` (a
  variable) and `APERTURE_BOT_PRIVATE_KEY` (a secret), and passes its token
  to checkout and the bot; a `github-token` of the person's own is kept. The
  bot names its commits after whoever its status comment was posted as
  (`authorFor` in `publish.ts`), so an app's commits show the app. The
  avatar to upload is `public/bot/aperture-bot.png` (from `.svg`), the same
  lens as `BotAvatar`.
- **The chat** (`src/components/bot/bot-chat.tsx`, `botChat` in
  `src/lib/github/bot.ts`, the turn itself in `src/lib/bot/chat.ts`, pure and
  tested) is the page's front: the person talks about the repo, the model
  reads it through read-only tools (open issues and pull requests, one
  thread, CI on the default branch, the bot's tasks; their text in
  `github-text.ts`), and work comes back only as `propose_task` cards. A card
  is sent by the person (`askBot`), never by the model, and once sent it
  becomes the task's live card. What GitHub returns reaches the model inside
  `<github>` tags, as data. The model is the person's own key or endpoint:
  `resolveModel(…, { replay: false })`, since a recording cannot answer about
  a real repository, so the chat works on the demo host too and each turn is
  recorded against the session cap like a Composer run. The conversation is
  kept per repository in the browser (`localStorage`), nowhere else.
- **Inputs stay in step**: `action-yml.test.ts` requires `action.yml` to
  declare exactly the inputs `action.ts` reads, and the README to list them.
- **Tests load a bundle** (`test-bundle.ts`): the loop's `@/` imports do not
  resolve under plain Node. `run.test.ts` drives the real loop and Agent
  Check with a scripted model, and runs the Docker case when a daemon is
  there. `action.test.ts` runs the Action against a GitHub API faked in
  memory and a bare repository as `origin`. `smoke.mjs` runs the built CLI
  against a stand-in model over HTTP (`--provider custom`, local endpoints
  being allowed outside production), then the built Action on a comment, with
  a fake GitHub over HTTP and the real Docker sandbox.

## Auth and the database

Auth is **on** here, so `.grok/app-env.json` carries no `VITE_AUTH_ENABLED` and
the flag defaults on. Several `scripts/*.test.mjs` assert the Grok template's
shipped defaults; they are hermetic now, exercising the mechanism against a
fixture rather than this workspace's configuration. Keep them that way rather
than re-pinning them to whatever the repo currently holds.

Run locally with `VITE_AUTH_ENABLED=false` and no `DATABASE_URL` to get the dev
user and PGLite. Never set that flag false _and_ a `DATABASE_URL` — the auth
layer throws on that combination by design.

## Every table is named for the nightly copy

`src/lib/backup/tables.ts` says of every table and column whether the nightly
copy of the database (`docs/backup.md`) holds it. A migration that adds one names
it there, or `src/lib/backup/backup.test.ts` fails. What signs somebody in or
spends money stays out, with the reason beside it. A sealed column goes in
`CONTENT_COLUMNS` (`src/lib/security/reencrypt.ts`) as well: else the copy holds
it as it is sealed, and nobody can open that once the site's key is gone.

Every new migration is named too. If each row from before it stays as it was, an
older copy still fits: `LEAVES_ROWS` in `src/lib/backup/restore.ts`. Otherwise
`CHANGES_ROWS` in the test.

## What a model is sent

Everything a model, a bot or an outside agent reads goes through
`src/lib/security/redact.ts` first: the server does it (`agent-guard.server.ts`,
`chat.ts` and `private-chat.ts` for the bots), and `runLoop` again for every run,
Aperture Bot's too. A file that `isSecretPath` names is not sent at all.

- **Give `redactSecrets` the file's path where there is one.** `password: name`
  is a password in YAML and code in TypeScript. Without a path it reads prose.
  `key-shapes.ts` knows a key by its form, `named-secrets.ts` a value by the
  name before it.
- **Hide first, then cut** (`hiddenThenCut`). Half a key is not recognised.
- **A piece of a file is judged by its place in the file.** A selected password
  has no name beside it: use `shownSelection` (`edits.ts`) for a selection,
  `tabContext` for the text around the cursor, `redactDiff` for a diff, and
  `withoutQuoted` (`hidden-in.ts`) for a message that quotes the code.
- **What an agent sends back must find its place again**, so a hidden value is
  always `[redacted]` or `[redacted private key]` (`MARK`), and hiding a text
  twice changes nothing more.
- A new kind of key goes in `SHAPES`, with a line in `redact.test.ts`. Put the
  sample together from pieces, or Agent Check reports it as a real one.
- The privacy page says what each send holds. Change it with the code.

## Saved secrets have their own key

Saved model keys, the custom endpoint key, the GitHub token, MCP servers,
ACP agent tokens and sealed user content use `src/lib/security/secret-box.ts`.
Values are written under `APERTURE_SECRETS_KEY` when it is set (`aperture.v2:<kid>:…`),
otherwise under a key derived from `BETTER_AUTH_SECRET` (`aperture.v1:…`, read
forever). `src/lib/security/reencrypt.ts` inventories credential and user-content
columns: add every new encrypted column there, or a rotation leaves it behind.
`SECRET_COLUMNS` is also what an isolated restore clears, so a credential missing
from it comes back to life in a recovered database.

Beside a sealed value nothing can be read, but for the keys that Settings names by
their last four characters: those columns say `showsEnd`. Seal all else with
`sealText`, which leaves no end, and the sweep below does the same for values
from before.

Every cookie that signs somebody in, or says that a sign-in is theirs, has a
`__Host-` name (`src/lib/auth/cookies.ts`, `stateCookieName` in
`src/lib/github/oauth.ts`): apps next to this one on the same domain are not
trusted, and a browser takes such a name only from this site.

A session, agent token or other grant that is looked up by its row must also pass
`aperture_credential_current(<issued at>, <operatorCredentialFloor()>)`. Never
authorize from Better Auth's signed session cookie alone
(`src/lib/auth/session-revocation.ts`, `docs/credential-recovery.md`).

Never read a project's autonomy mode or permissions straight from their tables to
decide what may run: after a database recovery the saved values do not apply until
the owner confirms them. Use `backgroundPolicy`, `loadProjectExecutionPolicy`, or
`aperture_autonomy_mode` and `aperture_project_held` in SQL.

- Re-encryption runs in the new deployment, once per server instance, started
  from account loading (`reencrypt.server.ts`). Never move it to build time:
  the old deployment still serves during a build, cannot read `v2`, and would
  pass the value on as a plaintext key.
- Rolling back past the deployment that first had `APERTURE_SECRETS_KEY`
  makes saved secrets unreadable until you roll forward again. Nothing is lost.
- Rotation: retain the legacy sign-in secret, move the existing secrets key to
  `APERTURE_SECRETS_KEY_PREVIOUS`, set a new current key and deploy. Stop
  all old-key writers before running the explicit operator sweep and the
  read-only audit (`npm run audit:encryption -- --rotate`, then
  `npm run audit:encryption`). A background sweep log is **not** evidence for
  retirement. Keep old keys until a backup/restore rehearsal and the audit
  on the intended database show no old or unreadable values and no plaintext
  credentials. See `docs/phase-5-integration.md` for the release gate.

## Search ranking has a benchmark — use it

`semantic_search` and the choice of project notes are measured, not assumed.
Before and after any change to tokenizing, cutting or scoring in
`src/lib/indexer/`, `src/lib/parser/chunk.ts` or
`src/lib/agent/memory-retrieval.ts`:

```sh
node --experimental-strip-types scripts/retrieval-bench.ts             # code, DEV
node --experimental-strip-types scripts/retrieval-bench.ts --history   # past changes as questions
node --experimental-strip-types scripts/memory-bench.ts                # notes, DEV
node --experimental-strip-types scripts/memory-bench.ts --history      # past fixes as notes
```

`--held-out` on either is the final check only. CI runs `npm run bench:search`
and `npm run bench:memory`: both sets, the code always as it was at the commit
in `scripts/retrieval-baseline.json`, so a new file cannot move the numbers.
They fail when less is found. After an improvement, run them with `-- --update`
and commit the file, so the gain is kept.

Tune against DEV and `--history`: 18 questions alone cannot tell a better
ranking from luck. Run HELD-OUT once, at the end, and do not change anything in
response to what it shows — a held-out set used to make a decision is no longer
held out. Queries are fixed; add new cases rather than rewording existing ones.

`chunk.ts` finds declarations by keyword and indentation, not with a parser: it
reads a whole project on every search and for the editor's autocomplete.
`chunk.test.ts` compares it with the Lezer parser on this repository.

Tried and rejected, with numbers where they say something, so it is not
rediscovered:

- Code search: chunking on Lezer declaration boundaries (neutral, and twice the
  index time), hashed vectors, word vectors (GloVe), matching the start of
  words, extra weight for word pairs or for comments, less weight for
  `scripts/`, words taken from the first results, overlapping pieces of long
  functions. None helped on both DEV and past changes.
- Notes: decisions and conventions always first (31 of 61 instead of 45), word
  vectors (two more of 61, for a download of many megabytes), parts of words
  (one to three more of 61, but fewer on past fixes), score per character (no
  difference). A list of synonyms was left out on purpose: whoever writes it
  has read the held-out tasks.

## This repository is also edited outside Grok

Work reaches `main` from two places: Grok's export, and pull requests made
elsewhere. Your workspace may not include everything already on `main`.

- **Do not delete files under `src/`, `scripts/`, `migrations/` or `.github/`
  unless the user asked for that file to go.** A file you do not recognise is
  more likely recent work from outside this workspace than something unused.
- The **Export guard** workflow fails any Grok export that deletes those files,
  and prints the `git revert` that restores them. A red Export guard after an
  export means work was dropped. It is not something to route around.
- It also fails if `main` was force-pushed, since that can remove commits
  outright where a revert cannot reach them.

What the guard cannot see: a line changed inside a file that both Grok and
another contributor edited. For those files, check `main`'s version before
exporting over it.
