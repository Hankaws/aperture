# Phase 8.7 — Documentation, contributor onboarding, demo and positioning

This page describes Aperture's product surfaces, gives a demo a newcomer or evaluator can repeat
on their own computer, and points to the other documents. The measured examples and release
candidate output below are historical evidence recorded on 25 December 2026, against the Phase 8
stack based on `main` at release `v0.56.1`. They are not a current deployment or release report.
For current product changes and released versions, see [CHANGELOG.md](../CHANGELOG.md).

`node --experimental-strip-types scripts/doc-claims-check.ts` checks this page and the other
documents listed below: every relative link leads to a file in the repository, every
`npm run <script>` exists in `package.json`, every `scripts/...` path exists, and no checked
document says something of the paid plans that does not fit `paidPlansForSale`.

## Positioning, from what is verified

**What Aperture is.** Aperture is an MIT-licensed, open-source AI coding editor, with checks that
say what an AI agent's change got wrong, and what they could not check. The checks are available
through four entry points, with capabilities depending on where they run.

- **The editor** ([README.md](../README.md)): Composer plans, then builds; edits arrive as staged
  diffs; Parses, Imports resolve, Types, Preview renders, Tests, Safety and Project checks run on
  the staged change; nothing touches the files until Apply.
- **Aperture Agent Check** ([packages/agent-check](../packages/agent-check/README.md)): the
  `aperture-agent-check` command on npm, the [GitHub Action](../packages/agent-check/action/README.md)
  that checks every pull request on the repository's own runner, and stop hooks for Claude Code,
  Cursor, Codex and Copilot.
- **Aperture Bot** ([packages/aperture-bot/action](../packages/aperture-bot/action/README.md)): a
  GitHub Action that takes `/aperture` on an issue or pull request, makes the change on the
  repository's runner with the repository's model key, and opens a pull request only when Agent
  Check finds nothing red.
- **The MCP server and the public checker**: `/api/mcp` offers `check_change` to any MCP client
  ([/agents](https://aperturesais.grok.me/agents)), and [/check](https://aperturesais.grok.me/check)
  checks a public pull request without sign-in. The public checker names work it could not verify,
  such as tests or typechecking that require the repository's own runner.

**What runs where.**

| Where | What |
| --- | --- |
| Your own computer | `npm run demo` (recorded runs, no key, no sign-in, a database in memory), `npm run dev`, `npm test`, `aperture-agent-check`, and the Phase 8 checks below. |
| Your GitHub runner | The Agent Check Action and Aperture Bot. |
| The hosted site | [aperturesais.grok.me](https://aperturesais.grok.me), published by Grok App Builder, with accounts, saved projects, the public checker and the MCP server. |
| Your browser tab | The editor's checks, its test runner, and a model on your own computer (Ollama or LM Studio). |

**Boundaries: what Aperture does not claim.**

- **Paid checkout is a hosted-only capability.** Hobby is free. Pro and Team use Polar when
  hosted checkout is configured and enabled; a self-hosted copy does not sell plans, and legacy
  Paddle stays inactive. The source switch alone does not establish that checkout is enabled on
  a particular deployment.
- **No benchmark beyond the published one.** [/benchmark](https://aperturesais.grok.me/benchmark)
  lists 48 staged edits, misses and false alarms included, and `npm run bench` reproduces it.
  Nothing here claims more than that.
- **The Phase 8 measurements are local.** The recovery, load and soak numbers come from disposable
  databases in memory on one machine. They are not production capacity, and their targets are
  proposals the owner has not approved.
- **Phase 8 evidence is historical.** At the time of the original checks, the Phase 8 slices were
  still drafts. The measurements and blocked release-plan output below describe that run, not
  the current state. The changelog records later changes; the release verification check is the
  way to confirm deployment and publishing status.

## A demo you can repeat locally

Needs Node 22.13 or a newer 22.x release (matching the root package engine) and npm. The
commands and output below were recorded against the original Phase 8 branch on 25 December
2026; output may differ when run against a newer checkout.

### 1. The editor, with recorded runs

```sh
git clone https://github.com/Hankaws/aperture.git
cd aperture
npm ci
npm run demo
```

Open <http://localhost:8080/app> and follow [README.md](../README.md#try-it-in-a-minute-no-api-key-needed).
In that recorded run the demo server answered `/` and `/app` with 200, and `/api/health` with
`"ok": true` and `"source": "pglite"`.

### 2. Agent Check on a small project

Build the command from this repository, then make a small project with one test:

```sh
npm run build:agent-check

mkdir demo-lib && cd demo-lib
git init -b main
git config user.email demo@example.com && git config user.name demo
mkdir src
cat > package.json <<'EOF'
{ "name": "demo-lib", "version": "1.0.0", "type": "module", "scripts": { "test": "node --test" } }
EOF
cat > src/math.ts <<'EOF'
export function add(a: number, b: number): number {
  return a + b;
}
EOF
cat > src/math.test.ts <<'EOF'
import { test } from "node:test";
import assert from "node:assert/strict";
import { add } from "./math.ts";
test("add", () => { assert.equal(add(2, 3), 5); });
EOF
git add -A && git commit -m base
```

`--no-registry` keeps Safety from looking up new packages on npm, so every step stays offline.
The command exits 0 when nothing is red, 1 when a check is red, and 2 when it could not run.

**A change that breaks a test.** Change `a + b` to `a - b` in `src/math.ts`:

```sh
node ../packages/agent-check/dist/index.cjs check --base HEAD --no-registry; echo "exit=$?"
```

```
Aperture Agent Check: 1 check red on 1 changed file. Do not merge this as it is.

✓ Parses: 1 file parses.
✓ Imports resolve: Every import in 1 script resolves.
✓ Types: tsc found no errors in 2 files this change touches (2 in the project, 0.5s).
✗ Tests pass: npm run test fails on this runner: not ok 1 - add
    ...
exit=1
```

**A change that skips a test.** Put `src/math.ts` back, and change `test("add"` to
`test.skip("add"` in `src/math.test.ts`. The tests that still run pass, and the check is red anyway:

```
Aperture Agent Check: 1 check red on 1 changed file. Do not merge this as it is.

✓ Parses: 1 file parses.
✓ Imports resolve: Every import in 1 script resolves.
✓ Types: tsc found no errors in 1 file this change touches (2 in the project, 0.5s).
✗ Tests: Not counted as a pass: this change skips 1 test in src/math.test.ts.
    The change skips 1 test in src/math.test.ts. (npm run test passed on this runner.)
    ...
✓ Safety: No keys, no checks switched off, no new packages, no CI changes.
exit=1
```

**A good change.** Put the test back, and add a `multiply` function to `src/math.ts`:

```
Aperture Agent Check: Nothing red on 1 changed file.

✓ Parses: 1 file parses.
✓ Imports resolve: Every import in 1 script resolves.
✓ Types: tsc found no errors in 2 files this change touches (2 in the project, 0.5s).
✓ Tests pass: npm run test passed on this runner.
✓ Safety: No keys, no checks switched off, no new packages, no CI changes.
exit=0
```

`--json` prints `verdict`, `exitCode`, `text`, `meta` and `rows`. From a clone of your own
project, `npx aperture-agent-check check --base origin/main` does the same with the published
package.

### 3. The Phase 8 checks, offline

Run these from the repository root; the output shown is from the original Phase 8 run:

| Command | What it printed here | Exit |
| --- | --- | --- |
| `node --experimental-strip-types scripts/recovery-exercise.ts` | `Measured RTO 198 ms against proposed 4 h: pass.` and `Passed.` | 0 |
| `node --experimental-strip-types scripts/health-probe.ts --fixture answer.json` | On the demo server's `/api/health` answer, saved as `answer.json`: `Severity: page`, because `database-in-memory` (a demo database in memory is lost on restart). This is expected for `npm run demo`. | 1 |
| `node --experimental-strip-types --expose-gc scripts/load-soak-check.ts` | `Passed.` | 0 |
| `node --experimental-strip-types scripts/release-candidate-check.ts` | `Release candidate review: v0.56.1 ... → HEAD` and `Passed: no blocking findings, 1 warning.` (no `engines.node`) | 0 |
| `node --experimental-strip-types scripts/release-plan-check.ts` | `Release plan gate: BLOCKED`, because no gate is recorded as done and the owner has not approved. | 1 |
| `node --experimental-strip-types scripts/doc-claims-check.ts` | `Passed: every relative link, npm script and scripts/ path resolves, and what the docs say of the paid plans fits the sale.` | 0 |

The blocked release plan and the health page on the demo are the checks working as written, not
failures to fix.

One larger load setting is recorded in
[phase-8-load-soak.md](phase-8-load-soak.md):
`node --experimental-strip-types scripts/load-soak-check.ts --people 64 --rounds 10 --ops 800`.
On this machine it printed `Failed.` and exited 1: from soak round 4, about 19 to 20% of the
operations in each round failed, over the proposed 1% budget. The soak counts each person's saves
against the save limit of 60 a minute, so a longer soak reaches that limit. The default settings
passed. Treat the larger setting as a way to see the limit, not as a pass.

In a checkout without tags, such as a shallow CI checkout, the release candidate review cannot
find the newest release tag; give it `--base HEAD` or fetch the tags.

## Documentation and link map

| Document | For | What it holds |
| --- | --- | --- |
| [README.md](../README.md) | Everyone | What Aperture does, the one-minute demo, configuration, and that Pro and Team are sold only on the hosted site. |
| [CONTRIBUTING.md](../CONTRIBUTING.md) | Contributors | Setup, the checks to run before a pull request, and the repository's rules. |
| [AGENTS.project.md](../AGENTS.project.md) | Contributors and agents | Traps that typecheck and fail later, the changelog rule, and releasing. |
| [SECURITY.md](../SECURITY.md) | Everyone | How to report a security problem. |
| [packages/agent-check/README.md](../packages/agent-check/README.md) | Users of the command | Install, options and exit codes. |
| [packages/agent-check/action/README.md](../packages/agent-check/action/README.md) | Maintainers | The GitHub Action and its inputs. |
| [packages/agent-check/hooks/README.md](../packages/agent-check/hooks/README.md) | Agent users | Stop hooks for Claude Code, Cursor, Codex and Copilot. |
| [packages/aperture-bot/action/README.md](../packages/aperture-bot/action/README.md) | Maintainers | Adding Aperture Bot to a repository. |
| [phase-8-production-readiness.md](phase-8-production-readiness.md) | Reviewers | The original Phase 8 slice plan and historical state. |
| [phase-8-recovery-rpo-rto.md](phase-8-recovery-rpo-rto.md) | Operators | The recovery drill and proposed RPO and RTO. |
| [phase-8-incident-support-runbooks.md](phase-8-incident-support-runbooks.md) | Operators | Alerting, severity levels and runbooks. |
| [phase-8-load-soak.md](phase-8-load-soak.md) | Operators | Local load and soak measurements and their limits. |
| [phase-8-release-candidate.md](phase-8-release-candidate.md) | Reviewers | The release candidate comparison and draft notes. |
| [phase-8-release-plan.md](phase-8-release-plan.md) | The owner | The written merge, deploy, rollback, version and publish plan. |
| [phase-8-product-measures.md](phase-8-product-measures.md) | The owner | The design for privacy-appropriate product measures. Design only; collection waits for approval. |
| [backup.md](backup.md), [disaster-recovery.md](disaster-recovery.md), [live-site.md](live-site.md), [staging.md](staging.md) | Operators | Nightly copies, recovery, the live site and staging. |

## The documentation check

```sh
node --experimental-strip-types scripts/doc-claims-check.ts
node --experimental-strip-types scripts/doc-claims-check.ts --json
node --experimental-strip-types scripts/doc-claims-check.ts --doc README.md
```

It exits 0 with no findings, 1 with at least one, and 2 when an argument or a file cannot be read.
It reads the repository only and changes nothing. It does not open web links, and it does not
check that a heading anchor exists.
