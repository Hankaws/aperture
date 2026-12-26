# Contributing to Aperture

Thanks for helping. Small, focused pull requests get merged fastest.

## Set up

Needs Node 22.6 or newer, and npm. Node 22 is what CI uses, and some tests start
Node with its permission model (`--permission`), which needs Node 22.

```sh
npm ci
npm run demo
```

This works on Linux, macOS and Windows. The replay model lets you exercise the whole Composer flow without an API key:
plan, Build it, staged diffs, checks and apply. Open
<http://localhost:8080/app>.

`npm ci` ends with a few known vulnerabilities in Better Auth, one of them
critical. They need features Aperture does not turn on, and
`src/lib/auth/plugin-advisories.test.ts` fails if one ever is. Don't run
`npm audit fix --force`: it moves Better Auth to a version our sign-in does not
work with yet.

## Before you open a pull request

CI runs these, so run them locally first:

```sh
npm run format:check   # formatting
npm run typecheck
npm run lint
npm test               # every *.test.ts / *.test.mjs, no build step

npm run qa -- --fast   # typecheck, lint and unit tests, a few minutes
npm run qa             # everything CI runs, browsers included, about 25 minutes
```

`npm run format` formats the code; `npm run qa` checks it too.
`npm run qa` needs ports 8095 to 8097 free and a browser for Playwright. Each
step's log is kept in a temporary folder it names, and a failed step prints the
end of its log.

Then:

- **Read [`AGENTS.project.md`](AGENTS.project.md).** It lists the traps in
  this repo that type-check and then fail. The one that catches everyone:
  tests run under bare Node, which does not resolve the `@/` import alias. A
  module that a test reaches must import with a relative path ending in `.ts`.
- **Add a test next to what you change** (`foo.ts` → `foo.test.ts`). Tests
  are found by glob, with no list to update.
- **Run what you changed.** Unit tests have passed over real bugs here more
  than once. If you touched the UI, try it in the browser, ideally with the
  replay model. If you touched the in-browser test runner, extend
  `src/lib/runner/runner.test.ts`, which runs real bundles.
- **Keep checks honest.** Nothing may report "passed" unless a check actually
  ran and passed. "Not run", with the reason, is always the fallback.
- **Add a changelog line.** Every pull request that changes the product adds one
  line to `CHANGELOG.md` under `## Unreleased`. `scripts/check-changelog-line.mjs`
  fails a pull request that changes `src/`, `server/`, `migrations/`, `public/`
  or a package's `src/` without one. A change nobody using Aperture could notice
  puts `No changelog: <why>` on its own line in a commit message instead.
- **Give a new server function a limit.** A server function that asks another
  server, starts work or adds a row begins with `overLimit`, and takes its input
  through a zod schema. `src/lib/security/server-fn-limits.test.ts` fails a new
  POST function without a limit, or one that does not ask who is calling.
- **Don't end a script or test with `process.exit(0)`.** It ends the run early
  and can hide a failure, and Agent Check marks it red in tests. Set
  `process.exitCode = ...` and let the process end by itself.

## Pull requests

- Keep each pull request small and focused on one change.
- Stacked work goes in draft pull requests, each based on the branch before it.
- Don't force-push a branch that others review or that other branches are
  stacked on. Add a commit instead.

## Where to start

- Read [`AGENTS.project.md`](AGENTS.project.md) and the traps it lists.
- The [adoption, demo and positioning guide](docs/phase-8-adoption-demo-positioning.md)
  walks through the demo and the checks, and maps the documents.
- Tests live next to the code they test, so a failing test names its area.
- Documentation fixes are welcome: a command or link that no longer works is a
  good first change.

## Recording a new replay

The replay model's recorded runs live in `src/lib/agent/replay.ts`, and each
covers one task on the demo project. To add one, record its `search` strings
against `DEMO_FILES` exactly. `replay.test.ts` fails if a recorded edit stops
applying.

## Licensing

By contributing you agree your contribution is licensed under the MIT License.
Don't send code you don't have the right to license that way. The Grok App
Builder template files listed in
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) are not ours to relicense:
keep changes to them minimal.
