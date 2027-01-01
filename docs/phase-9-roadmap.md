# Phase 9 — Source provenance, portable hosting and agent quality

**Proposed on 31 December 2026.** This is an implementation roadmap, not a
claim that the outstanding work is done. It was drafted against
[`main` at 54472b6](https://github.com/Hankaws/aperture/commit/54472b664d4e29e511ffd1f319628124e0e2eefc).
The existing Phase 6 and Phase 8 documents retain their historical evidence;
this phase starts from the code now in main, not from the old draft stack.

The product direction remains hybrid: open-source, deterministic checks for
any agent, and a hosted service that adds convenience and collaboration.
The immediate priority is a reliable, demonstrable checking experience,
with the core under our own control and an explicit record of everything
that remains third-party material.

## Order and release gates

| Priority | Slice | Outcome | Dependency |
| --- | --- | --- | --- |
| P0 | 9.1 Provenance and independent replacements | A source inventory, required notices, tested replacements where useful | None |
| P0 | 9.2 Portable build and release | A protected, repeatable deployment outside Grok; matching release evidence | 9.1 inventory |
| P1 | 9.3 Agent verification | Old test failures no longer provoke unrelated edits or needless model calls | 9.1 boundaries |
| P1 | 9.4 Agent evaluation | A reproducible offline benchmark plus separately approved, capped real-model runs | 9.3 |
| P1 | 9.5 Proof and first users | Fresh public PR evidence and actionable beta feedback | 9.2; existing checker |
| P2 | 9.6 Hosted reliability | Measured capacity, failure recovery and durable job operations | 9.2 |
| P2 | 9.7 Commercial readiness | Verified hosted entitlements, seat changes and support readiness | 9.2, 9.6 |

Each slice starts as a small, reviewable PR. Acceptance conditions are recorded
against the actual commit and environment, not inferred from a previous
version. A failed or unavailable check cannot count as a pass. Where one
engine serves several surfaces, run a shared contract test against those
surfaces; do not make the editor greener by weakening the Action, or vice
versa. Keep the existing changelog and release conventions in
[AGENTS.project.md](../AGENTS.project.md).

### 9.1 — Provenance and independent replacements (P0)

Read [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) before changing a
file. It already distinguishes Grok App Builder template material (not
covered by this project's MIT license), UI/UX Pro Max and its upstream MIT
license, adapted Agency roles, and separately licensed dependencies.
The independent inventory audit continues; this roadmap does not claim the
notice list is exhaustive.

**First finding to address:** [the type-check regression fixture](../src/lib/workspace/type-check.test.ts)
is identified in its source comment as a cut-down example from OpenBot PR
[#16967](https://github.com/openbot-hub/openbot/pull/16967). At that PR's
pinned head, the upstream [license](https://github.com/openbot-hub/openbot/blob/8a0a7a57321e6f61640cf58727fd0f93f12d1193/LICENSE)
is PolyForm Noncommercial 1.0.0. This is evidence about the pinned source,
not a legal conclusion or an assertion about the current upstream tip.
Prioritize an independently authored synthetic regression fixture with the
same test intent. Separately review earlier distributions and remaining
PR-derived fixtures: replacing the present file does not automatically
resolve any historical distribution or license obligations.

**Deliverables:**

- A machine-readable provenance manifest for tracked code, assets,
  documentation and bundled material. Each entry has a path or narrow
  scope, classification (original, adapted, vendored, generated,
  dependency, template or unknown), origin and pinned revision when
  verified, license and notice reference, evidence, review state and
  proposed treatment. Unknown stays unknown: a commit author or a
  similar file name is not proof of authorship or redistribution rights.
- A prioritized replacement issue list. Start with verified noncommercial
  or unknown-origin material, before permissively licensed examples.
  Separate optional imported material from runtime contracts and ordinary
  dependencies. Treat
  `src/lib/bot/roles.ts` as a candidate for original role specifications
  based on Aperture's actual bot capabilities, keeping stable role IDs
  and validating legacy selections. Consider removing optional
  vendored tooling from a future portable distribution if it is not
  needed there, rather than renaming it or claiming it as ours.
- New implementations should use independent requirements and behavioral
  tests, not superficial rewording. Retain provenance and notices for
  remaining or derivative material, including portions of mixed files.
  Review rights to redistribute separately if the source or terms are
  unclear. This is an engineering record, not a legal opinion.
- A narrow CI change guard ensures newly introduced third-party or
  unknown material is recorded and required notices are not silently
  deleted. No false claim of complete clearance from automated scanning.
  Keep the inventory/guard separate from file-by-file replacements.

**Acceptance:** inventory reviewed for all tracked files, unknown items
explicit; replacement PR changes one surface and preserves public behavior,
saved role selections, required credits and host contracts. Test
original specifications independently from upstream implementation.
Confirm the actual distribution artifacts carry the appropriate notices.
If a component cannot be safely replaced, record why and defer it.

Do not rewrite React, Better Auth, CodeMirror, cryptography, or other
maintained dependencies merely to count fewer outside libraries. Reduce
dependence on mixed template code by defining and testing boundaries first.

### 9.2 — Portable build and release (P0)

[THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) names template sections
in `src/lib/auth/`, `src/lib/app-data/`, `src/lib/db.ts`, the preview
bridge, `.grok/`, `server/`, platform scripts and `vite.config.ts`. Some
contain our additions as well. Document their responsibilities and put
new host-neutral functionality in independently authored modules behind
small, tested interfaces. Preserve the original Grok integration and
branding contract while it is still hosted there; do not remove managed
files or change auth semantics just to establish portability.

There is already a protected PostgreSQL 18 acceptance path; see
[acceptance.md](acceptance.md) and [staging.md](staging.md). The isolated
run [52967404948](https://github.com/Hankaws/aperture/actions/runs/52967404948)
is evidence of two-user isolation, deletion and a restore across 42
tables on an earlier acceptance candidate, not of a current live deploy.
Build on it instead of making new production database changes.

At this audit the application package was 0.59.0; the latest public
[app release](https://github.com/Hankaws/aperture/releases/tag/v0.58.0)
was v0.58.0, [Agent Check](https://github.com/Hankaws/aperture-agent-check/releases/tag/v1.39)
v1.39 and [Bot](https://github.com/Hankaws/aperture-bot/releases/tag/v1.51)
v1.51. Release state changes over time: re-read it before claiming that
merged work (including the read-only GitHub workflow change in
[#845](https://github.com/Hankaws/aperture/pull/845)) has reached users.
The public health endpoint could not be read from the audit environment.

**Deliverables:**

1. One documented host-neutral build profile using the existing app and
   acceptance workflows, with separate provider adapters and configuration
   contracts. New settings default to the least privileged safe behavior;
   no template redistribution assumptions.
2. A protected replay-mode deployment with a fresh, version-matched,
   disposable PostgreSQL database and deletion journal. Record build SHA,
   DB major, backup/restore and rollback evidence. Reuse direct TLS and
   restricted journal roles; never copy production secrets.
3. A release checklist that verifies the candidate, dependency lock,
   current upstream advisories, exact built assets, published versions,
   downstream Action and Bot versions, and the live service. Use the
   existing [release-candidate checks](phase-8-release-candidate.md),
   [release plan](phase-8-release-plan.md) and `npm run release:verify`.
   Record differences rather than claiming that a merge deployed code.

**Acceptance:** clean install/build with the repository CI toolchain;
protected login, two-user isolation, account deletion and independent
journal replay tested; same-major backup/restore matches every table and
database structure; rollback rehearsed; local replay editor, public
checker and generated workflow checked in real browsers. Verify that
the new host has no real users or shared database and that the existing
Grok integration has not changed.

A production move is a different decision. The current
[live-site runbook](live-site.md) describes limitations on Grok-managed
database export/restore and explicitly warns against unpublishing or
changing host-managed credentials. Do not migrate real accounts, upgrade
the production PostgreSQL engine, or cut over DNS from this phase.

### 9.3 — Baseline-aware agent verification (P1)

**Status:** the comparison below is in since
[#855](https://github.com/Hankaws/aperture/pull/855), for complete output of
Node's own test runner, and since
[#863](https://github.com/Hankaws/aperture/pull/863) of Vitest and Jest. Other
tools stay red, and the scripted benchmark takes as many calls as before. The
next paragraph describes the code before it.

The [Phase 6 findings](phase-6-agent-maturity.md) describe an existing
failure causing an unnecessary model call in three of the four harbor-api
jobs. Current server-side code still runs the staged version in
[`checkStaged`](../src/lib/agent/loop.ts) and gives the agent a fix prompt
when it fails. The existing
[`auto-verify`](../src/lib/sandbox/auto-verify.ts) report distinguishes
passed, failed and not run, but has no baseline failure classification.
The editor already explains pre-existing failures.

**First agent-quality PR:**

- Compare a failing staged run against an unchanged baseline on the
  same isolated runner, with the same script, toolchain, input policy and
  limits. Prefer a valid cached baseline keyed to immutable inputs;
  otherwise run once within the approved budget. If the baseline cannot
  execute, classify the result as inconclusive, never passed.
- Distinguish an unchanged pre-existing failure, a newly introduced
  failure, a mixed result, and a failure whose identity cannot be
  determined reliably. Only newly introduced failures justify an automatic
  fix prompt. Preserve failure evidence, red safety checks and the
  existing one-fix bound. A changed or disabled test is not exonerated
  by comparison with an earlier run.
- Carry the outcome into the agent review receipt and user-facing check
  results without leaking source, secrets or untrusted tool output into
  privileged instructions.

**Acceptance:** tests of old-only, new-only, mixed, flaky/inconclusive,
changed/disabled tests, invalidated baseline, denied runner, budget cap,
timeout and abort; no additional paid calls for unchanged old failures;
no wider edits prompted by old failures; no false pass. Keep local
`npm run bench:agent` at its scripted baseline and measure actual change
in verify/fix counts. Use offline/replay runs before any paid provider.

### 9.4 — Agent evaluation (P1)

The existing
[agent benchmark](../scripts/agent-bench.mjs) runs twelve scripted tasks
with held-out graders, and has a manual real-provider path with a dollar
limit. The scripted score is a test of the agent loop, not of real model
quality. [Phase 6](phase-6-agent-maturity.md) also notes incomplete real
external-agent verification and the network restriction of its local
real-model code runner.

**Deliverables:** expand fixed held-out tasks with failure/recovery,
conflict, permission and tool-use cases; run real-code evaluation in an
independently isolated disposable environment with no secrets or
unapproved network access; add provider/ACP conformance fixtures before
small real runs. Report completion, mistakes missed, false alarms,
model calls, retries, cost, time and unknown outcomes separately. Never
imply a scripted response establishes real-model quality.

**Acceptance:** new cases have known passing and failing controls; no held-out
grading data goes to the agent; quotas and deadline enforced, no provider
fallback without explicit prior choice, no private projects sent; offline
benchmark and retrieval/memory regression checks pass. A real provider/key
and spending ceiling require owner approval before use. Do not enable
unrestricted background external tools to improve a score.

### 9.5 — Public proof and early adoption (P1)

[The public PR measurement write-up](proof-action/README.md) covers 137
public agent PRs measured at v0.38.0 and a static-only recheck at v0.48.8.
Its limits and missing runs are documented. The current checker is newer;
a new measurement is higher value than another round of homepage
rewriting.

**Deliverables:** rerun the frozen, labeled corpus on an exact current
checker commit, first in a static-only mode with no package scripts,
tokens or comments sent to the sampled repositories. Any test-executing
evaluation belongs in a separate disposable, isolated environment.
Publish a versioned comparison stating which problems were caught,
missed, false alarms or not run, with reasons. Do not combine incompatible
static and test-executing scores. Keep the original measurements.

Use the existing [beta field guide](launch-beta.md) and
[issue #836](https://github.com/Hankaws/aperture/issues/836) rather than
invent another outreach campaign. The guide targets five independent
developers and five developer/reviewer pairs. With consent, record
anonymous notes on getting started, interpreting checks and whether
the reviewer would keep an edit; prioritize repeated obstacles rather
than guesses about desired features.

**Acceptance:** recorded example and real public PR work through the
actual public entry point; benchmark controls and read-only collection
reproduced; at least four of five in each beta cohort finish independently
and distinguish an old failure from a new one before widening the pilot.
Lost work, account crossover, or misleading payment blocks expansion.
Use the existing privacy-friendly checker counters first. New
[product measures](phase-8-product-measures.md), including any new
telemetry, require the existing disclosure and owner-approval steps.
No unsolicited contact with third-party PR authors.

### 9.6 — Hosted capacity and durable work (P2)

The [load and soak report](phase-8-load-soak.md) is a disposable local
measurement, not a measure of hosted capacity. The recovery design in
[Phase 6](phase-6-agent-maturity.md) already checkpoints server jobs,
uses claim fencing, and refuses unsafe restarts of opaque outside
agents; browser runs still stop when their tab closes. Keep those
distinctions clear in product language.

**Deliverables:** run the existing protected
[`load-agents.mjs`](../scripts/load-agents.mjs) and
[`staging-load.mjs`](../scripts/staging-load.mjs) harnesses on an isolated
PG18 deployment with replay/stand-in models. Measure near and distant DB
latency, pool waits, concurrency, rate limits, job recovery and memory,
then agree realistic service targets. Start with the documented staging
budget (at most 1% errors and p95 no more than three seconds on its
specified read workload), not a promise about all workloads. Report
writes and agent jobs separately. Consider a durable worker for recovering
lost jobs when the editor is closed, only after the load and recovery
evidence warrants it; retain claim fencing and per-project policy checks.

**Acceptance:** repeatable capped load, cross-account isolation, no
duplicate claims or external writes, documented capacity and stop limits;
recovery when a worker dies, when all tabs close, when budgets are
exhausted, and when external work has an uncertain outcome. Recovery
targets are measured and owner-approved, with a rehearsed restore and
support procedure. No production load test.

### 9.7 — Hybrid commercial readiness (P2)

The [owner launch checklist](phase-7-owner-launch-checklist.md) records
open items for Team seat changes in the Polar sandbox, read-only
production readiness and actual hosted capability checks.
[Phase 7](phase-7-commercial-platform.md) defines the free core versus
hosted conveniences. Re-check current configuration before any claim
that all commercial capabilities work.

**Deliverables:** verify seat transitions 3 → 2 → 4 and duplicate/stale
webhooks in the isolated sandbox; exercise hosted PR checks, sandbox
allowance, limits, the Admin permission surface and account isolation
with test accounts; prepare support and rollback processes. Verify
entitlements on the server, not only by hiding UI. BYOK/local models,
the open-source CLI/Action and MCP checking remain available without
a hosted subscription as defined in the existing project boundary.

**Acceptance:** sandbox billing and seat tests pass, rejected roles and
cross-account calls cannot access paid capabilities, limits cannot be
bypassed by multiple sessions, kill switch verified in isolation, and
support procedures reviewed. Live sales changes, paid test purchases
or production billing settings wait for separate approval; no real
card or account data in fixtures.

## Scope limits and decision record

This roadmap does not authorize a production deploy or database
migration, a release/tag publication, a live payment, new spending,
new telemetry, external outreach, removal of required credits, or
changes to permissions. Do not force-push or weaken an existing test,
security gate or approval. No code or license ownership beyond the
verified inventory is asserted.

For each slice record the starting commit, evidence path, exact reviewed
head, acceptance results (including anything not run) and the next
decision. Keep partial work draft. Use narrow fixes and independently
verified behavior rather than a large rewrite.

**Recommended next sequence:** provenance inventory and the synthetic
OpenBot regression replacement; portable-host release evidence; then the
baseline-aware verification PR. Run the existing beta pilot once the
public entry point is verified, and let repeated real user obstacles
guide subsequent upgrades.
