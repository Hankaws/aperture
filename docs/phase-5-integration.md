# Phase 5 — Integration and release gate

Status: **draft integration candidate; do not merge or deploy yet.**  
Baseline audit: 2026-12-22. Main snapshot: `2b788225926c9289c7a4d1fa9771c621c24d428c`.  
Development stack tip: [#578](https://github.com/Hankaws/aperture/pull/578) at `df46015d866fccadaf7c0b751ab228d8e02ff3b3`.

## Candidate scope

The linear development stack contains 28 draft pull requests, 377 commits ahead of the audited main (zero behind), and 133 changed files before this stabilization patch. The integration branch carries that exact tip and the stabilization patch; it does not modify or close original branches. Earlier drafts are not independently merged on top of the integration candidate.

| Pull request                                         | Change                                                                  | CI at audited head                                                      |
| ---------------------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| [#542](https://github.com/Hankaws/aperture/pull/542) | feat(agent): add configurable workspace autonomy modes                  | [success](https://github.com/Hankaws/aperture/actions/runs/50873422200) |
| [#544](https://github.com/Hankaws/aperture/pull/544) | feat(projects): expose project rename and autonomy controls             | [success](https://github.com/Hankaws/aperture/actions/runs/50877418149) |
| [#547](https://github.com/Hankaws/aperture/pull/547) | feat(agent): isolate background jobs by project                         | [success](https://github.com/Hankaws/aperture/actions/runs/50788583513) |
| [#548](https://github.com/Hankaws/aperture/pull/548) | feat(agent): pause and resume queued jobs                               | [success](https://github.com/Hankaws/aperture/actions/runs/50788593909) |
| [#549](https://github.com/Hankaws/aperture/pull/549) | fix(agent): scope execution consent to projects                         | [success](https://github.com/Hankaws/aperture/actions/runs/50788606917) |
| [#550](https://github.com/Hankaws/aperture/pull/550) | feat(agent): add project activity dashboard and job retry               | [success](https://github.com/Hankaws/aperture/actions/runs/50788617555) |
| [#552](https://github.com/Hankaws/aperture/pull/552) | feat(agent): add durable job lifecycle audit events                     | [success](https://github.com/Hankaws/aperture/actions/runs/50871161072) |
| [#553](https://github.com/Hankaws/aperture/pull/553) | feat(agent): show durable project activity timeline                     | [success](https://github.com/Hankaws/aperture/actions/runs/50788638676) |
| [#554](https://github.com/Hankaws/aperture/pull/554) | feat(agent): add project execution capability policies                  | [success](https://github.com/Hankaws/aperture/actions/runs/50871168765) |
| [#559](https://github.com/Hankaws/aperture/pull/559) | [Phase 3.4] Audit project execution permission changes                  | [success](https://github.com/Hankaws/aperture/actions/runs/50851052498) |
| [#560](https://github.com/Hankaws/aperture/pull/560) | [Phase 3.5] Enforce project execution budgets                           | [success](https://github.com/Hankaws/aperture/actions/runs/50852982527) |
| [#561](https://github.com/Hankaws/aperture/pull/561) | [Phase 3.6] Recover from transient project model refusals               | [success](https://github.com/Hankaws/aperture/actions/runs/50857403719) |
| [#562](https://github.com/Hankaws/aperture/pull/562) | [Phase 3.7] Schedule recurring autonomous project tasks                 | [success](https://github.com/Hankaws/aperture/actions/runs/50861462711) |
| [#563](https://github.com/Hankaws/aperture/pull/563) | [Phase 3.8] Add project agent notifications in Composer                 | [success](https://github.com/Hankaws/aperture/actions/runs/50865064591) |
| [#564](https://github.com/Hankaws/aperture/pull/564) | [Phase 4.0] Coordinate dependent Composer builders and scoped reviewers | [success](https://github.com/Hankaws/aperture/actions/runs/50868337897) |
| [#565](https://github.com/Hankaws/aperture/pull/565) | [Phase 4.1] Save and reuse project agent teams                          | [success](https://github.com/Hankaws/aperture/actions/runs/50871250124) |
| [#566](https://github.com/Hankaws/aperture/pull/566) | [Phase 4.2] Share project memory across agent teams                     | [success](https://github.com/Hankaws/aperture/actions/runs/50874884898) |
| [#567](https://github.com/Hankaws/aperture/pull/567) | [Phase 4.3] Review agent lessons before saving shared project memory    | [success](https://github.com/Hankaws/aperture/actions/runs/50878745656) |
| [#568](https://github.com/Hankaws/aperture/pull/568) | [Phase 4.4] Integrate deterministic task-aware project memory           | [success](https://github.com/Hankaws/aperture/actions/runs/50976466516) |
| [#570](https://github.com/Hankaws/aperture/pull/570) | [Phase 4.5] Memory intelligence foundation                              | [success](https://github.com/Hankaws/aperture/actions/runs/50976561215) |
| [#571](https://github.com/Hankaws/aperture/pull/571) | [Phase 4.5.1] Interactive project memory review                         | [success](https://github.com/Hankaws/aperture/actions/runs/50977218432) |
| [#572](https://github.com/Hankaws/aperture/pull/572) | [Phase 4.6] Memory provenance and reversible archiving                  | [success](https://github.com/Hankaws/aperture/actions/runs/50979173453) |
| [#573](https://github.com/Hankaws/aperture/pull/573) | [Phase 4.6.1] Server project memory retrieval analytics                 | [success](https://github.com/Hankaws/aperture/actions/runs/50980282103) |
| [#574](https://github.com/Hankaws/aperture/pull/574) | [Phase 4.6.2] Project memory review dashboard                           | [success](https://github.com/Hankaws/aperture/actions/runs/50989411836) |
| [#575](https://github.com/Hankaws/aperture/pull/575) | [Phase 4.7] Composer memory context transparency                        | [success](https://github.com/Hankaws/aperture/actions/runs/50993453193) |
| [#576](https://github.com/Hankaws/aperture/pull/576) | [Phase 4.7.1] Memory context receipts                                   | [success](https://github.com/Hankaws/aperture/actions/runs/50994915498) |
| [#577](https://github.com/Hankaws/aperture/pull/577) | [Phase 4.8] Portable memory backups and conflict-safe restoration       | [success](https://github.com/Hankaws/aperture/actions/runs/51001870856) |
| [#578](https://github.com/Hankaws/aperture/pull/578) | [Phase 4.9] Background and scheduled memory receipts                    | [failure](https://github.com/Hankaws/aperture/actions/runs/51020157661) |

All 28 Export guard and Changelog line checks passed at their audited heads. The first 27 CI runs passed; #578 failed only its browser replay-demo job after passing typecheck, lint, formatting, unit tests, accessibility, launch, and both action bundle jobs.

## Stabilization patch

The replay browser demo starts on a disposable local workspace and edits a file as the background task runs. The sync controller assigns a project ID after its first save. Strict project-ID filtering introduced in #578 can hide the older unassigned run. Preserve an opaque browser-local workspace instance ID across first save and reload; reset it on a new demo, local import, or remote adoption. New unassigned runs can still be reviewed in that same instance after saving, never in a different same-name workspace. The model-turn guard still requires the exact original project scope. No receipt is synthesized or migrated into a newly assigned project.

Validation of the patch: 98 targeted Node tests; isolated desktop/mobile Playwright fixture using real background runner, cards, receipt components and mocked service/workspace state, including unsaved-to-saved review and no new-scope automatic request; one full ordered PGlite schema upgrade test seeding two prior-version workspaces and jobs (same project names, distinct owners, preserved files, revisions and history; wrong-owner and invalid receipt constraints rejected). [Phase 5.1 full CI](https://github.com/Hankaws/aperture/actions/runs/51024090562), Export guard and Changelog line subsequently passed, including the actual replay demo.

## Migration inventory

Audited main has migrations 0001–0024. Phase 5.1 added 0026–0039 (14 files); Phase 5.2 incorporates the original 0025 from #541 unchanged and adds 0040 for owner/project binding. Do not renumber, edit applied migrations, or deploy a partial set.

| Range     | Scope                                                        |
| --------- | ------------------------------------------------------------ |
| 0025      | Short-lived exact sandbox approvals                          |
| 0026–0029 | Autonomy, job payloads, projects, pause/resume               |
| 0030–0033 | Job events, execution policies, policy history, budgets      |
| 0034–0036 | Recurring schedules, notification reads, project teams       |
| 0037–0039 | Project memory, retrieval stats, job receipts                |
| 0040      | Project-scoped approvals; discard pre-scope ephemeral grants |

## Phase 5.2 — Exact sandbox approval security

This reconciliation goes beyond #541's owner/script/host/snapshot restriction by including the actual project identity in the durable row and atomic consume predicate. A scoped issuance and consumption require that the owner still owns that project and its script/external-network policy allows it. Registry-only execution also rechecks script admission. The pending card contains only the scope/fingerprint, never the grant. The server re-derives the script, exact sanitized workspace hash, hosts and paths; altered or incomplete cards fail closed, including a long command the card cannot display in full. Grants are short-lived, single-use, in memory only, dispatched to the clicked foreground Composer continuation, stripped from unattended/external/crew/inline paths, and not sent to the model. A project switch or stale card during the asynchronous response does not forward the grant. A consumed grant may need a fresh approval if a later quota race or abort prevents execution. Approval is an authenticated same-site request, not proof of physical user presence.

Validation: 126 targeted tests (125 regression suite plus saved-card test; strengthened migration and actual admission tests rerun), including all ordered migrations from the old single-workspace schema; pre-project ephemeral grants invalidated; exact hash, scope and host checks; concurrent single-consumption; revoked/expired/mismatched/foreign tokens; policy-denied issuance and consumption; real quota and sandbox runner admission on PGlite with a fake runner (no external network, no live data). Only the correctly authorized run gained the extra hosts and spent one quota slot. The full Phase 5.2 CI later failed on two scoped-approval test fixture types (see Phase 5.4); replay demo, launch, accessibility and action bundle jobs passed. Live browser/sandbox acceptance remains pending.

## Phase 5.3 — Content key rotation and verification

The sweep now covers all nine credential and twenty user-content columns identified in the app's encryption writers: legacy/current workspaces and project names, bot names/instructions/chat entries/titles/last lines/memory, job instructions/payloads/results/errors/receipts, schedule instructions, team definitions and per-project sealed memory. Credential plaintext is still migrated; historical plaintext content remains untouched and is reported by the audit (the existing next-save encryption policy remains). JSONB workspaces preserve their original envelope; rotation compares the complete original cell and primary key, including both keys of project memory. Revisions, ownership, job status, retrieval statistics and timestamps are unchanged. Pages use the primary key rather than offsets, with smaller pages for large workspace/payload values.

The background sweep remains deployment-time, once per server instance after account loading, not build-time. It skips current-key values for efficiency; its counts are **not** a retirement gate. The explicit audit authenticates current and old ciphertext, counts plaintext and unreadable data per field, and verifies sealed workspace documents can be decoded. Unexpected nested files envelopes block retirement rather than being silently treated as plaintext. No ciphertext, user IDs, key material, plaintext or driver error text is printed. This is an inventory of Aperture app-level encryption, not Better Auth's independently managed tokens, hashes or other unencrypted database metadata. The existing secret box format still exposes its last-four hint; removing content hints and migrating existing hints is separate work.

### Operator runbook (not executed against live data)

1. Rehearse on a restored copy of the intended production database with the matching migration set and key material. Back up the database and securely retain all original key material separately; prove the backup can be restored. Use a secured shell/secret manager, never paste secrets into commands or logs.
2. Keep the existing sign-in secret (needed for v1). If there is already a previous key, finish its rotation before starting another. Set the previous secrets key to the existing current value and configure a new strong current key. Deploy a compatible candidate; stop traffic to all old deployment writers, background workers and schedulers. Do not roll back to a writer that cannot read the new boxes.
3. With explicit DATABASE_URL and the exact same sign-in/current/previous key environment as the candidate, first check the target and run the read-only command:

   ```sh
   npm run audit:encryption
   ```

4. Only on the approved target and after old writers are drained, explicitly run the resumable compare-and-swap sweep and audit:

   ```sh
   npm run audit:encryption -- --rotate
   npm run audit:encryption
   ```

   Exit 0 means the inventoried snapshot contains no old or unreadable boxes and no plaintext credential; 1 means blocked, 2 means the command did not complete or configuration was invalid. Check every field and resolve unreadable boxes from backups or the correct keys; never delete them to make the report pass. Conflicts are not overwritten: repeat after settling concurrent writes. Legacy plaintext content counts are a separate at-rest coverage gap, not key dependence.

5. Rehearse opening data and restoring the backup using the intended retained key set. Keep old keys for backup recovery. Only after a fresh read-only audit, writer fencing, staging acceptance and explicit operator approval may the previous key be removed from the active environment or the sign-in secret be changed. Re-audit after deployment. A clean snapshot cannot prove a different deployment will not write old ciphertext later, and the command never modifies environment keys.

Validation: 147 targeted Node tests passed (the Phase 5.2 regression suite plus at-rest, secret-box and expanded sweep tests). The final focused encryption suite exercised all 40 migrations on disposable PGlite, both workspace encodings, two owners, multi-page queries, concurrent project-memory modification, legacy plaintext, missing keys, current-tag corruption, repeat rotation and current-key-only verification. Full hosted CI, production-equivalent PostgreSQL rehearsal and backup restore remain release gates.

## Phase 5.4 — Workspace synchronization and project boundaries

The browser sync controller now delegates to a deterministic sync engine with a lifecycle epoch, browser workspace instance, exact project ID and navigation request guard. A pending first create can finish writing only its captured non-secret file snapshot into the project it created; it cannot bind another local import. Later saves, conflicts, errors and baselines are applied only to their originating workspace and project. Stopping the lifecycle prevents follow-up requests from stale completions. Account sign-out may explicitly flush the last unmounted editor, but not an explicitly halted lifecycle.

Switch/create waits for the outgoing project's save and refuses to replace the workspace when that save fails, a foreground agent is running, or files, revision or local review history change while the destination is loading. Two competing loads cannot commit out of order. Conflict actions use only the exact active project; there is no first-project fallback. A missing project or unreadable startup snapshot blocks writes and preserves local files for export/recovery. An intentionally empty saved project is no longer mistaken for an unsaved demo, including after hydration. Unreadable encrypted project content is not returned as an empty map.

Distinct project adoption clears browser-only Composer messages, checkpoints, commits, copies, refusals, selection, and secret file paths rather than inheriting them from the previous project. When browser-only work is present, the person is warned and must confirm before leaving. The application still stores only one local editor history: the server saves non-secret workspace files, not the browser-local history or secrets; export them first if needed. Same-project refresh retains its local history and secret files. A first-create request already dispatched to the server may leave an empty/new saved project if its lifecycle ends or navigation is interrupted; no automatic deletion or reassignment is attempted.

Reconciled the preceding CI failures without changing the original drafts: [#580 CI](https://github.com/Hankaws/aperture/actions/runs/51047487860) flagged two test fixtures missing the new scoped approval fields; [#581 CI](https://github.com/Hankaws/aperture/actions/runs/51049452262) also flagged a union narrowing error in the encryption audit. Both approval fixtures now match the production type, and the audit narrows its optional storage property. The complete [#582 CI run](https://github.com/Hankaws/aperture/actions/runs/51068399395) passed all six jobs at the Phase 5.4 head.

Validation: 188 targeted local Node tests passed. Fifteen deterministic delayed-response sync tests cover stale create/save successes and conflicts, same-name local imports, multiple save revisions, startup races, failed saves, competing loads, conflict rebase, deliberate file deletion, foreground-work refusal, missing/corrupt projects, cancellation and lifecycle/sign-out fencing. Additional tests exercise secret-path isolation, empty persisted workspace hydration and non-empty versus unreadable encrypted content. Browser-signed-in multi-project acceptance remains pending; hosted CI passed at the Phase 5.4 head.

## Phase 5.5 — Cumulative staging candidate

This branch starts from the exact [#582](https://github.com/Hankaws/aperture/pull/582) head, `fa7f0a98fa43f29f9600ff9b0ce0e00815796ba8` (399 commits ahead of audited main, zero behind). It targets main directly for cumulative review, not merge authorization. Do not independently merge the intermediate stacked drafts.

### Alternative proposal decisions

- [#551](https://github.com/Hankaws/aperture/pull/551) ([CI passed](https://github.com/Hankaws/aperture/actions/runs/50871148889)) and #552 both occupy migration 0030, with incompatible event identifiers and columns. Retain #552's bigint identity, ordering, event names and notification-read contract. Add migration 0041 to capture previous and destination statuses when known, record inserts in all supported statuses, and enforce owner/project scope with project-delete cascade. Backfill the destination from the recorded event only; historical previous statuses remain unknown. Ordinary finished-job pruning still retains audit history. The migration removes previously orphaned non-null scoped event rows (and cascading reads) only when their owning project no longer exists. Do not apply #551's migration to this schema or upgrade a database already using the alternative 0030 without a specifically reviewed conversion.
- [#569](https://github.com/Hankaws/aperture/pull/569) ([CI failed](https://github.com/Hankaws/aperture/actions/runs/50887326835)) offered literal contradiction/duplicate review. Keep the canonical #570–#572 lifecycle, retrieval and save rules, and add read-only saved-note advisories in project memory settings. Check enabled, non-archived saved notes across the whole project, even when filtered. Compatibility-normalized exact duplicates and matching explicit negative/positive Decision or Convention phrases are warnings only; questions, unrelated categories and semantic conjectures are not classified as conflicts. No automatic edits, archival or permission changes.

### Account and project retention

Review of the project-deletion path exposed an account-deletion gap: the old endpoint removed legacy account records but not the newer project registry and associated records. Migration 0042 adds a security-invoker database function invoked only with the authenticated owner ID. Existing account-owned project and unassigned rows are purged atomically, including jobs, event history, memory, teams, schedules, budgets, execution grants, settings, tokens, and auth sessions. Shared billing organizations and global aggregate/abuse counters are preserved. Subscription cancellation still precedes deletion; local active-job cancellation is best-effort after commit. An injected failure proves the database purge rolls back, but does not reverse an external subscription cancellation. It is not a global writer fence: authenticated requests already in flight, other worker processes and billing callbacks need concurrency verification and hardening before release. Do not treat a successful row purge as proof of distributed cancellation.

Validation: all 192 locally available targeted Node tests passed across 36 test files. New database tests apply the actual migrations to disposable PGlite, verify audit history, transition metadata, retention and cross-owner isolation, account-dependent table coverage, cascading receipts, idempotence and rollback. Saved-note tests verify deterministic, non-mutating warnings and exclusions. Full [Phase 5.5 hosted CI](https://github.com/Hankaws/aperture/actions/runs/51089266047), export guard and changelog checks passed. Real PostgreSQL and signed-in project-specific acceptance remain gates.

### Staging acceptance matrix

Use a separately provisioned disposable PostgreSQL database and isolated test credentials; do not point the candidate at production. No live account deletion, deployment, or key rotation is authorized by this PR.

| Area                  | Required rehearsal                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Migration paths       | Apply all current migrations from empty; independently restore an audited main-schema snapshot and upgrade. Verify old rows, receipt IDs, scope constraints and migration ledger. Back up and successfully restore the staging database before destructive tests.                                                                                                                                                               |
| Identity and projects | Two test owners, each with same-name projects; exercise slow-network save/switch/import, conflict resolution, missing/unreadable project, sign-out and export of browser-only history. Verify no cross-owner or cross-project data.                                                                                                                                                                                             |
| Execution             | Exercise ask/auto/controlled autonomy, exact one-use consent, policy precedence, parallel and scheduled jobs, budget reservation and background retry fencing. Verify no server-only imports in browser output.                                                                                                                                                                                                                 |
| Memory                | Review duplicate and literal opposition warnings without mutations, archive/edit/search and backup/restore with destination revision and owner isolation.                                                                                                                                                                                                                                                                       |
| Audit and deletion    | Verify pause/resume/retry and retained audit events after ordinary pruning; delete one test project and verify event/read cascade without altering other projects. Delete an isolated disposable account, verify all inventoried owned rows and sessions disappear, and attempt concurrent authenticated writes, remote-worker claims and billing callbacks. Block release if they can recreate rows or execute after deletion. |
| Encryption            | Audit old/current/wrong-key reads, compare-and-swap sweep, stale writers, current-key-only staged reads and recovery from backup. No removal of previous active keys without explicit approval and a fresh audit. Legacy plaintext and content last-four hint remain separate review items.                                                                                                                                     |

## Phase 5.6 — Account deletion write fence and PostgreSQL rehearsal

The starting point is [#583](https://github.com/Hankaws/aperture/pull/583) at `692b7f7b21828830e506f687ec0801f6a71573ad` (401 commits ahead of audited main; zero behind). All six hosted CI jobs passed, together with the export and changelog workflows. Earlier candidate branches remain untouched.

Migration 0043 preserves the one-statement purge and adds an account-scoped transaction fence in the database. Every inventoried application table with `user_id`, the identity row and namespace/owner rate counters are guarded on insert/update; receipts and auth session/account rows keep their existing foreign-key cascades. Deletion takes an exclusive transaction advisory lock before purging and records a SHA-256 digest of the owner ID in the same transaction. Writers use a shared transaction try-lock before checking that digest: a writer admitted first finishes before the purge, whereas a writer arriving during the purge fails without waiting on a row lock. A rolled-back delete also rolls back the digest. The default READ COMMITTED isolation is required for fresh visibility, and incompatible isolation levels are explicitly refused. No historical deleted IDs are reconstructed.

The committed digest (not a raw ID, email, timestamp or content) is retained indefinitely, and identity reuse with the exact same ID is refused. It is pseudonymous security metadata, not anonymous data, so retention, restore and sign-in behavior need privacy/maintainer review; the delete confirmation and privacy page explain it. Anonymous visitor and shared demo-pool IDs are not eligible for account deletion and keep their prior data-isolation behavior. Global counters are preserved. New tables with `user_id` require the fence; a schema coverage test enforces this.

The authenticated session resolver also verifies the persistent fence, so Better Auth's signed cookie cache cannot authorize a deleted account. Rate limiting continues to fail open for generic database unavailability as before, but explicit deletion-fence refusals fail closed. A background worker now monitors its exact claimed job ID, owner and claim timestamp: verify before external execution, after results, and poll while running. Lost claims, cancellation, or failed verification abort the local controller; checks are coalesced and timers are released. This is cooperative cancellation (two-second poll delay plus database latency), not a guarantee that a request already accepted by an external provider can be withdrawn. A database outage can leave running rows for the existing recovery path.

The fence covers inventoried database writes, not all external effects. Foreground requests already authenticated before deletion, remote ACP/MCP/model operations that ignore signals, checkout/cancellation races, email verification issued after deletion, and duplicate sign-in/gate re-materialization need separate signed-in/concurrency and privacy review. A late billing update cannot recreate a user-settings row, but external subscription cancellation still happens before the database purge and cannot be rolled back. Restoring a backup that predates deletion can lose the fence; restore procedures must account for that before traffic resumes. No actual account, production data, key, deployment, or subscription is touched by this PR.

Validation: 206 locally available targeted Node tests passed (195 integration tests and 11 rate-limit tests). PGlite tests cover trigger inventory, late writes, rate-counter and identity rejection, no ledger after rollback, new account/visitor behavior, independent owners, and claim monitoring. Embedded PGlite alone does not establish that distinct database connections contend correctly. The new isolated PostgreSQL 16 CI job applies every migration from empty and from the 0001–0024 released-schema fixture, then checks two real concurrent connections, both write/deletion orderings, rollback and owner isolation. The script refuses non-loopback targets or databases not named `aperture_fence_test` and creates only randomly named test schemas. The [Phase 5.6 PostgreSQL run](https://github.com/Hankaws/aperture/actions/runs/51099137553/job/157789501315) passed the fresh and released-schema upgrades and both deletion/write orderings. The [combined CI run](https://github.com/Hankaws/aperture/actions/runs/51099137553) passed all 2,278 tests, formatting, browser replay, signed-in launch smoke, accessibility, and bot bundle; typecheck and Agent Check were red solely for the missing PGlite result-row type in the deletion rollback test. Phase 5.7 fixes that fixture. The actual production-equivalent restore and signed-in acceptance remain required.

## Phase 5.7 — Billing coordination and foreground account revocation

This candidate starts at [#584](https://github.com/Hankaws/aperture/pull/584), `b9fe444ef76cb9699ce4f9a0432b85c918ac550a` (403 commits ahead of audited main, zero behind). The actual PostgreSQL 16 migration and two-connection deletion exercise passed. The two CI failures were both TS2339 in the untyped result of the account-deletion rollback test; the query now has its explicit boolean row type. The 2,278 tests, replay, signed-in smoke, accessibility, bot, formatting, export guard and changelog checks passed at that prior head.

Migration 0044 adds a durable per-owner billing-operation claim on the existing settings row. Checkout creation, paid-plan mutations and account deletion mutually exclude each other across processes. The claim assigns a unique operation ID and remains held across provider calls without an open database transaction. A completed local outcome releases its matching claim; a non-idempotent or ambiguous mutation leaves it held, including process failure. No expiry or automatic second charge. A fresh checkout includes its operation ID in provider custom data; a successful checkout requires a recorded transaction ID before a URL is returned. The last stored checkout is checked even after the former 30-minute link-reuse window: reuse only a verified open transaction for the same recent price, otherwise confirm cancellation before replacing it. A completed checkout permits another purchase only when reconciled to the known canceled subscription. An unreadable, pending, unknown or unassociated payment blocks a new checkout. An earlier successful plan change is checked against the provider's current price and owned subscription before another mutation, even if its webhook has not arrived.

Deleting an account claims the same operation slot, verifies the provider's currently stored checkout and subscription ownership, closes an open checkout before deleting, and confirms cancellation of every known subscription (including one linked by a completed checkout whose event has not arrived). An unresolved transaction or cancellation prevents the purge. The SQL purge wrapper verifies the exact deletion claim under the 0043 exclusive owner lock. Webhook updates defer while deletion holds the claim; a signed recognized subscription event for a fenced deleted account rechecks ownership/live status at Paddle, confirms immediate cancellation, or returns a retryable failure. This also handles already-canceled duplicates. No account row is rebuilt. Existing earlier transactions not referenced by local records, payments already accepted, refunds, changed price configuration, provider dashboard/portal activity, and provider retention remain external reconciliation risks; cancellation is not a refund. Before deployment, drain all old billing writers so older code cannot bypass the new coordination.

The shared model loop (including signed-in foreground turns and team workers) and remote ACP entrypoint now check owner existence and the persistent deletion fence before dispatch, poll during execution, and recheck before returning success. They preserve ordinary deadlines and anonymous preview/replay behavior; confirmed account loss suppresses subsequent emitted events and triggers cooperative abort. This does not retract output or external effects already delivered, and provider operations can ignore cancellation. Verify live multi-instance behavior before release; standalone model, MCP, sandbox and bot endpoints not using these loops need separate review.

### Ambiguous payment recovery — operator rehearsal required

A held claim is a security brake, not a lease. A crash can intentionally block even account deletion until staff reconcile the outcome. Before launch establish a reachable support path and rehearse the procedure with a stub/sandbox provider. Inspect the claimed kind, exact operation ID and start time on the restricted settings row. For checkout, reconcile Paddle transactions using the account ID and `custom_data.aperture_operation_id`; store the verified transaction ID/price or confirm the old transaction is canceled. For plan changes, confirm current subscription state, invoices and payment status before releasing. For deletion, confirm all known transactions/subscriptions are settled or canceled. If outcome is unknown, do not clear the claim. Only after reconciliation and draining the original worker may an operator clear the exact matching claim using a parameterized compare-and-swap on owner and operation ID. Never clear all claims, guess a transaction ID, expose credentials, or ask a user to pay again. No recovery operation is performed in this PR.

Validation: 244 available local targeted tests passed, including the prior database suite, payment-provider fetch stubs, durable claim exclusivity, ambiguous outcome retention, exact claimed purge, checkout replacement and ownership, and foreground revocation with normal deadline preservation. The PostgreSQL 16 CI script now also races checkout and deletion claims from independent connections and checks the deletion-claim predicate. The [Phase 5.7 hosted CI run](https://github.com/Hankaws/aperture/actions/runs/51112375783) subsequently passed all seven jobs, including 2,293 tests with zero failures, formatting, typecheck, replay, signed-in launch, accessibility and both action bundles. The [extended PostgreSQL run](https://github.com/Hankaws/aperture/actions/runs/51112375783/job/157836083133) passed fresh and released-schema upgrades, concurrent billing claims and claimed deletion. No actual payment provider, account, production migration, key or deployment was changed.

## Phase 5.8 — Signed-in multi-project browser acceptance

The existing launch smoke exercises a signed-in visitor and a second device. The additional `scripts/smoke-projects.mjs` journey targets the remaining project isolation and account-revocation risks through ordinary UI actions. It creates two identically named projects for one generated user and a third identically named project for an independent user; each has its own saved file marker. It checks exact-ID switching, a project-specific autonomy override, execution policy (scripts and jobs), budget, separate memory notes, archive/restore without re-enabling, and scoped JSON downloads. A clean browser profile signs into the first owner to verify the persisted project files and settings; the second owner must not see the first owner's project IDs or notes. The journey deletes only the generated first account, refuses its credentials, replays its captured previously successful read using its original session, and checks that the second owner's file, settings and note survive.

Safety: this runner accepts no external URL, selects its own loopback port and fresh preview process, uses the in-memory database, refuses local dotenv configuration and passes a narrowly allowlisted process environment with disposable auth credentials and loopback issuer. Browser profiles reject non-loopback-origin requests. No model turns, provider purchases, real activation or deployment occur. The existing browser launch CI job runs it after the normal visitor smoke, using the same build but a separate preview and separate accounts. 246 available local targeted Node tests passed (244 inherited, plus the two new generated-account and environment-isolation tests); syntax and Prettier checks also passed. The full browser journey must pass hosted CI before this gate is considered verified. The [Phase 5.8 run](https://github.com/Hankaws/aperture/actions/runs/51119182685) passed all 2,295 Node tests, typecheck and formatting, replay, account-fence PostgreSQL, and both action bundles. The regular visitor smoke passed; the new journey stopped before opening a browser because Nitro/Vite's ANSI formatting split its announced preview URL. Phase 5.9 fixes that with an exact-port, ANSI-aware readiness check and regression test; new hosted evidence remains required.

Still required: production-equivalent backup/restore and key-rotation rehearsal; authenticated staging smoke using approved disposable accounts; scheduler/teams and live-provider sandbox acceptance; security review and operational sign-off. The loopback browser suite does not substitute for those gates or authorize a merge or deployment.

## Phase 5.9 — Encrypted backup and disaster recovery rehearsal

Added a disposable recovery fixture shared by a local PGlite binary archive test and a dedicated PostgreSQL 16 CI job using same-version `pg_dump` (custom format) and `pg_restore` into freshly generated databases. The complete schema, migration ledger, per-table row counts and row fingerprints must match the recovery point; the original fixture database is removed before recovery. Fixture archives are authenticated under a separate generated AES-GCM key entirely in memory. Wrong-key, tampered and truncated archives fail before restore.

The fixture includes two independent surviving owners, identically named projects with encrypted files, memory and credential fields under old and legacy encryption keys, policy and budget, schedules, running jobs, approval/session/agent tokens, and a durable unresolved billing claim. A deleted owner is already fenced in the backup; another is deleted after its recovery point; a third identity is created and deleted entirely after that point. The independent complete digest-only ledger is simulated in memory. Replaying confirmed deletion hashes against restored owner scopes removes matching data, preserves unmatched fences and is idempotent. Stale jobs are stopped with audit events, schedules disabled, sessions/verification/approvals/agent tokens removed, budget reservations preserved and the ambiguous billing claim retained. A second independently restored archive after rotation must pass the full encryption storage audit with only the new secrets key and decrypt both surviving owners' samples.

See [disaster recovery release gate](disaster-recovery.md). These fixtures do not establish production backup existence, retention, an independent durable fence journal, provider reconciliation, runtime cookie/worker invalidation, or RPO/RTO. 250 locally available targeted regression tests passed; the strengthened final six recovery and browser-helper tests were rerun successfully, and syntax and Prettier passed. The [Phase 5.9 hosted run](https://github.com/Hankaws/aperture/actions/runs/51121679936) passed 2,299/2,299 Node tests and the [real PostgreSQL 16 encrypted backup / restore job](https://github.com/Hankaws/aperture/actions/runs/51121679936/job/157868896001), including both restores and key rotation. The ordinary visitor smoke succeeded. The separate project browser journey reached the editor but failed on a strict locator that matched both Create project and Create project rules; Phase 5.10 makes the locator exact and handles an early click failure. New hosted checks remain pending; no live restore, provider action, key retirement, deployment or merge occurred.

## Phase 5.10 — Independent authorized-deletion journal

Migration 0045 adds a singleton primary journal binding/high-water mark and a two-stage claimed-deletion protocol. The authenticated deletion handler requires an independently provisioned TLS-verified journal before touching billing on a real database. After the exact durable billing claim and settlement, the primary atomically stops active jobs, disables schedules and commits an irreversible owner hash fence. It retains the claim if an append or purge outcome is unknown. Only after receiving an independent digest authorization can it complete the exact fenced claim, with an atomic purge and monotonic bound checkpoint. Older claimed-purge callers fail closed. The PGlite preview explicitly uses a local-only sentinel, with no external credentials.

`ops/deletion-ledger.sql` provisions an append-only journal in a separate database; the writer is granted only fixed-function execute access. Digest uniqueness and a locked singleton allocator make repeat append idempotent and sequences contiguous through rollback. Recovery readers verify identity, an independently supplied minimum head, exact contiguous sequence coverage and digest uniqueness. The separately configured read-only export writes an exclusive restricted file, not an encrypted/signed manifest; authorized storage/authenticity controls remain required. The journal records authorization **before** destructive purge, not proof of completion. A primary lost before an independent append may still lose an unfinished request, which must be reconciled with authoritative records before reopening traffic.

The recovery fixture now uses a separate database with the actual journal and claimed-deletion flow rather than an in-memory list. It destroys the primary before reading the journal, replays the verified prefix including unmatched digests, advances the restored binding checkpoint, quarantines stale work, re-keys, and restores again. The PostgreSQL driver races two connections appending the same and different digests and proves rollback creates no sequence gap. Local tests cover role denial of direct table access, configuration, malformed digest/wrong identity, lost append response, outage before append, rollback of final purge, preserved claims/owner fencing, stopped work, retry, other-owner isolation, missing sequences and regressed snapshots. All 252 locally available targeted tests passed (including nine focused journal, billing, recovery and browser-helper tests), along with formatting and syntax.

See [independent deletion journal](deletion-journal.md) for the required separate physical failure domain, least-privilege roles, historical fence bootstrap, authenticated external checkpoints, reader export, and reconciliation gates. No real journal service was provisioned or bound, and no real restore, payment, deletion, key retirement, or deployment occurred. A real database's deletion path deliberately refuses to operate without a correctly provisioned and bound journal; this is a blocking deployment prerequisite, not a silent fallback. The [Phase 5.10 CI run](https://github.com/Hankaws/aperture/actions/runs/51124512746) passed 2,301/2,301 Node tests, typecheck/lint, replay, PostgreSQL account fencing, independent-journal encrypted backup/restore, both action bundles and accessibility. The ordinary visitor smoke passed; the signed-in multi-project journey verified exact-ID switching but timed out selecting the saved project in execution settings. Phase 5.11 explicitly labels that selector, surfaces fetch failures and adds a bounded retry; hosted acceptance remains required.

## Phase 5.11 — Deletion recovery operations

Migration 0046 adds restricted, digest-only primary inspection functions (no PUBLIC execution), with a separate exact-claim capability. The read-only CLI compares a verified independent journal prefix with a coherent primary observation and rechecks the journal head before classifying it. Redacted aggregate output distinguishes unfinished billing, pending append, pending purge, overdue claims and integrity mismatches; failures cannot report healthy. The optional threshold defaults to 300 seconds. Independent authenticated checkpoints are still required.

A separate operator CLI defaults to read-only planning. Explicit apply requires a single exact, already-fenced deletion claim, matching owner/operation confirmation, asserted independent billing settlement, no integrity blocker, and verified reader/writer endpoints. It never calls a provider, creates a new claim, prepares a fence, clears claims, or does batch replay. It re-inspects the writer, appends idempotently, completes through the locked exact-claim function, and independently verifies the resulting fence and lack of owned rows. Failure requires inspection before retry. Already-completed plans do not prove the original operation ID. Journal-only authorizations on an old restore cannot be applied with this tool.

See [operator runbook](deletion-recovery-operations.md) for least-privilege roles, exit codes, explicit environment configuration, limits and scheduling prerequisites. Monitoring scans the full owner inventory and verified journal prefix; assess performance before enabling a recurring private alert. No real credentials, production data, provider calls, monitoring schedule, restore or deployment are changed. The browser settings selector now has an explicit label, role-based locator and visible load failure with a bounded retry; the earlier failure's underlying cause is not yet established. The extended disposable backup fixture verifies one explicit operator reconciliation and flags journal-only missing fences before fixture replay. All 256 locally available targeted regression tests passed (including 10 focused operator, recovery and smoke-helper tests), with syntax and formatting checks and both CLI entrypoints failing closed with exit 2 in an unconfigured environment. The [Phase 5.11 hosted CI run](https://github.com/Hankaws/aperture/actions/runs/51127668465) passed all 2,305 Node tests, typecheck/lint, both PostgreSQL jobs, replay, accessibility and both bundles. The ordinary visitor smoke passed. The new multi-project journey passed exact-ID switching and reached the settings budget check, where two inputs named daily_tokens caused a strict-mode locator error. Phase 5.12 scopes the field to the server budget fieldset; full hosted browser acceptance is still required.

## Phase 5.12 — Isolated restored-database replay and cutover prerequisites

The shared isolated recovery module replaces fixture-only replay/quarantine. A separate TLS-only CLI defaults to read-only plan and offers read-only verification. It checks independently approved exact journal head and UUID, a named freshly marked recovery database owned by its dedicated restricted session login, other non-superuser CONNECT privileges and observed connections, separate DNS endpoints, migration ledger, public table ownership and row-level filtering. These checks do not prove physical isolation or external state; explicit independent operator review and frozen traffic/journal writers remain required.

Explicit apply confirms the exact marker and checkpoint; one transaction locks all public application tables without waiting, refuses extra unjournaled primary fences or ineligible/oversized replay, purges only independently authorized matching owners, retains all digest fences including those absent from the snapshot, advances the correctly bound head, stops stale work, disables schedules and invalidates stored session/verification/approval/agent-token artifacts. It preserves surviving billing claims and reservations, verifies all known owner scopes and artifacts before commit, re-reads the exact journal prefix, and independently rechecks after commit on the guarded connection. A missing exact checkpoint, owner residual, lost isolation, contention or inconsistent result cannot authorize traffic. Unknown commit outcomes require read-only inspection, not blind retry; sequences may advance on rolled back inserts. The CLI always reports that traffic is not authorized. It never changes CONNECT, opens app access, mutates the independent journal or contacts providers.

See [isolated restore replay and cutover prerequisites](isolated-restore-replay.md). The shared disposable backup fixture exercises the new logic including read-only planning, stale checkpoint/migration mismatch, unjournaled fence, isolation failure and observed journal change before commit, unhandled owned row rollback, successful quarantine, repeated replay, preservation of independent owners/billing, and independent current-key restore. The PostgreSQL 16 CI driver additionally exercises the database comment/CONNECT/second-connection guard with generated isolated DB and login. All 259 locally available targeted regression tests passed (including the new configuration and mocked isolation tests and strengthened disposable PGlite backup/restore). Syntax and formatting checks passed and the unconfigured CLI returned redacted exit 2. The signed-in acceptance script scopes the daily token input and save button to the server execution budget fieldset. The [Phase 5.12 hosted run](https://github.com/Hankaws/aperture/actions/runs/51131243682) passed 2,308/2,308 Node tests, typecheck/lint, both PostgreSQL jobs (including the real role/marker/CONNECT isolation guard and replay), replay, accessibility and both bundles. The regular visitor smoke passed. The signed-in multi-project journey still found two identical budget inputs in that fieldset after exact-ID switching. Phase 5.13 adds an explicit project-owned form marker and input association, refuses duplicate fields on save, and requires exactly one form and field for the selected project. The cause of the duplicate DOM was found in Phase 5.14 (see below). No real provider, recovery database, live credentials, role changes, replay, cutover, deployment or monitoring schedule are authorized here. Live restore gate still requires independently authenticated backups/checkpoints, representative load, live revocations/provider reconciliation and explicit security/operations approval.

## Phase 5.13 — Runtime recovery database guard

The runtime guard uses the reserved recovery database namespace and database comment from Phase 5.12, checks the URL before connecting and the actual PostgreSQL catalog on the same checked-out client before ordinary application queries. No cached allow decision or environment-based bypass. An unavailable/malformed/timeout probe or a marked/reserved database rejects with redacted PFR01/503; failed or denied connections are discarded. Better Auth uses a guarded Kysely PostgreSQL dialect instead of a raw separate pool, including check on checkout and before statements/commit, with rollback cleanup preserved. Auth HTTP, popup and cached-session verification, agent entry and scheduler requests explicitly verify runtime access; job/scheduler queries and claim monitoring already use the shared SQL surface. Rate limiting refuses runtime guard failures rather than falling back to memory-only allowance. Real database health checks are no longer served from a warm cached success. Preview PGlite semantics remain unchanged.

The deploy-time migrator checks URL and actual connection before making schema/ledger changes, each ordinary statement and commit. No automatic deploy migration on an isolated recovery target. Separate approved operator tools retain their isolated reader/recovery paths. See [runtime recovery guard](runtime-recovery-guard.md) and the independent replay/cutover prerequisite runbook. A restore under an ordinary name without marker cannot be automatically distinguished; the runtime guard is an extra safety barrier, not a network ACL or a distributed stop switch. Keep the old application and worker versions drained, isolated targets named and marked, writer/network access frozen through independent authorized cutover; a marker change can race with admitted SQL/remote effects or a transaction snapshot. No automatic unmarking/renaming, privilege change, provider action, deploy or live recovery.

All 266 locally available targeted tests passed, including runtime refusal/redaction, warm checkout/recheck, commit/rollback and HTTP cache/work refusal, rate-limit rejection and source-boundary checks (local workspace is a partial checkout; hosted CI scans the complete repository). The final focused guard/rate-limit/source-boundary suite passed after hardening. Formatting and syntax checks passed. The PostgreSQL 16 CI recovery driver now additionally verifies normal SQL and Kysely authentication adapter transactions/rollback, actual catalog refusal for a marked ordinary-name database and a reserved-name database, denied warm/new connections, and real deploy migration refusal before any migration ledger appears. Real staging latency/throughput remains a release gate.

The [Phase 5.13 hosted run](https://github.com/Hankaws/aperture/actions/runs/51135208507) passed all 2,315 Node tests, both PostgreSQL jobs, end to end, accessibility and Aperture Bot. It failed on a TypeScript overload in the guarded auth pool (TS2394, which also turned the Agent Check red) and on the signed-in multi-project journey, which found two "Project note" fields. Both are fixed in Phase 5.14.

## Phase 5.14 — Session revocation and credential recovery

**The duplicate fields were a product bug, not a test problem.** Project Settings rendered the budget, notes and schedules as three siblings with the same React key. React keeps one child per key, so on a project change it removed only the last of the three and left the previous project's budget and notes on the page beside the new ones. This also explains the duplicate budget inputs of Phases 5.12 and 5.13. The three now sit in one keyed group, and `scripts/sibling-keys.test.mjs` fails on any two siblings in the app that share a key. With that fixed, the journey reached steps it had never run. Two assumptions in the script needed correcting: a sign-in refused by the rate limiter (429) was read as a refused password, and a file row was looked up without the "Unsaved" mark its own browser shows.

**Sessions.** Better Auth accepts its signed session cache for five minutes without a lookup, so a revoked session kept working for that long, on an ordinary sign-out as well as after a recovery. Server functions now check the session's own row in the query that already checked the deletion fence, and `/api/auth/*` drops the cached copy before Better Auth reads it.

**Recovered databases.** The isolated replay records the recovery (migration 0047), and sessions, agent tokens and sandbox approvals issued earlier are refused even if their rows return. It now also clears saved provider and integration credentials and linked OAuth tokens, and asks for an explicit decision about password sign-ins. Runs in progress stop if the recovery mark changes. `APERTURE_CREDENTIALS_NOT_BEFORE` gives the same cutoff to a database restored any other way. The Phase 5.13 guard, owner scoping and the embedded preview are unchanged. See [sessions and credentials after a recovery](credential-recovery.md), including what is not covered.

**Verified locally:** the complete Node suite, typecheck, lint and formatting; the disposable restore rehearsal and the deletion-fence job on a real PostgreSQL 16 server; the signed-in multi-project journey, to its end; and the built app on PostgreSQL 16, refusing a revoked session's cached cookie, a pre-recovery session and a pre-recovery agent token. **Not verified:** a real backup, provider or deployment, and the added cost on real traffic (one more query for each `/api/auth/*` request that carries a session).

The [Phase 5.14 hosted run](https://github.com/Hankaws/aperture/pull/592/checks) passed every check: Node tests, typecheck and lint, both PostgreSQL jobs, end to end, the launch and multi-project smokes, accessibility and both bundles.

## Phase 5.15 — Restored settings need their owner

Phase 5.14 left one gap: a project that its owner had moved from Autonomous to Manual after the snapshot was Autonomous again in the copy, with its old permissions and budget. Projects older than the recovery cutoff are now held. They run as Manual with every capability off until their owner confirms the restored settings under Settings → Agents. The account default is confirmed separately. Saved settings are shown and kept, never rewritten. The cutoff is the one from Phase 5.14, so rows that return later are held as well, and a database that was never recovered behaves as before.

The server decides this in one place, SQL functions in migration 0048, used when a job is started, retried, resumed or claimed, when a schedule comes due, when a sandbox script is approved or run, and when an agent's permissions are loaded. The three-argument `schedule_allowed` stays for the previous version during a rollout and applies the stored cutoff. See [settings owners confirm again](credential-recovery.md).

**Verified locally:** the complete Node suite, typecheck, lint and formatting; the recovery rehearsal and deletion-fence job on a real PostgreSQL 16 server; and the built app on PostgreSQL 16 in a browser at computer and phone width: no panel before a recovery, the panel and editor notice after it, a stale confirmation refused, and each mode applying again only once confirmed. **Not verified:** a real backup or deployment, and the cost of the extra lookups under load.

## Phase 5.16 — Staging rehearsal for background work

The owner's handover lists "real staging and release candidate" as its Phase 5.15. That number was already used for restored settings, so this work is 5.16. It covers the part of that plan that can run on disposable servers. The Node suite uses an embedded database with a single connection, so two workers could never overlap in it.

Two rehearsals now run in CI on PostgreSQL 16, in the job "background work across servers":

- `scripts/test-jobs-postgres.mjs` runs six workers with separate connection pools against the app's own claim, slot, schedule, budget and result code: one claim per job, the plan and project limits, the daily budget, overlapping timer calls, stop against claim, a stale worker against its replacement, account deletion, lost connections and a full pool. It also prints what the Phase 5.13 guard costs per query.
- `scripts/test-servers-postgres.mjs` runs two copies of the built app on one database: both timers firing together, a job stopped while the other server runs it, and every database connection cut repeatedly under constant requests.

They found two defects, both fixed here:

- **A lost database connection ended the server process.** Nothing listened for errors on a connection while it was in use. Released versions have this for sign-in and session queries; the Phase 5.13 guard extended it to every query. A failover or restart at that moment took down every request and job on that server. Now only the request using the connection fails.
- **A spent daily budget could be spent again around midnight UTC.** A model call that waited for the budget lock across midnight kept the old date, cleared the new day's usage and moved the day back. Migration 0049 reads the clock after the lock and never moves the day backwards.

**Known behavior, unchanged:** a background job whose server cannot reach the database is abandoned rather than allowed to continue unverified, and shows as running until the 15-minute recovery window passes. Retrying an old scheduled run while a newer one is live runs both; only the timer avoids overlap. The guard adds one round trip to each statement, so its cost grows with the distance to the database.

**Not covered:** a hosted staging deployment, a production-sized load or connection limit, real model providers and billing, and signed-in browser sessions spread over two servers.

## Phase 5.17 — Upgrading while people use the app

Every production build migrates the database before the new version takes traffic, so the released version (0.54.7, one saved workspace per account) keeps running on the new schema until the switch. `scripts/test-upgrade-postgres.mjs` rehearses that with both real builds on PostgreSQL 16, in the CI job "upgrade from the released version": two people work in the released app, the database is migrated under them, one keeps editing and the other deletes their account, and then the new version takes over the same address.

It found three defects in the candidate, all fixed here. None is in a released version.

- **Work saved during the switch did not appear.** Migration 0028 copied each workspace into a project once. The released app went on saving to the old table and showed "Saved", but the new version opened the older copy on any other device. Migration 0050 makes each such save follow into the project. If the project was edited in the new version meanwhile, neither side is overwritten: the save becomes its own project.
- **An account deleted during the switch left its files.** The released app deletes table by table and does not know the project tables. Migration 0050 finishes the deletion, and records the deletion fence, when the identity is removed.
- **Everybody returning in the same browser got a second copy of their project.** The browser held a revision but no project. It now reopens the project whose content is exactly what it last saved, and puts unsaved edits on top. If the content differs, it still saves its own project, as before.

**A tab left open across the switch** cannot save any more. It says "Not saved", keeps the work, and saves it to the same project after a reload.

**Going back** to the released version works on the migrated schema, and what it saves then is kept beside the newer work. It shows each account's last work from before the switch, not projects edited in the new version, so treat going back as an emergency step and prefer a fix forward.

**Still open:** an account deleted by the released version during the switch is fenced in this database but not in the independent journal. Bind the journal after the released version has stopped, so these are included when the historical fences are checked. The rehearsal uses one server at a time on loopback, small projects and no hosted platform.

## Phase 5.18 — Tools for a hosted staging site

No staging site exists yet: creating one needs the owner's approval. This adds what will run against it, described in [staging.md](staging.md), and rehearses it in CI on real PostgreSQL databases.

- `scripts/staging-acceptance.mjs` runs the signed-in two-owner journey from Phase 5.8 against a web address, then checks the database itself: the deleted account has no row in any owned table, and the other owner's work is intact.
- `scripts/staging-load.mjs` raises the number of people in steps and stops at the first step with more than 1% failures or a p95 over three seconds.
- `scripts/staging-target.mjs` decides what they may touch: a database marked for staging that holds only their own accounts, never the live host.
- `.github/workflows/staging.yml` runs them on a push to a `staging` branch, which does not exist yet.

The journey now also sends one owner's exact, previously successful request with the other owner's valid session, and requires a refusal that is not merely "signed out".

The rehearsal is the first time a signed-in person deletes their account through the app on a real database, with a journal bound over verified TLS and a role that can only append. The journal shares the test server, so this shows the protocol and not independence. Without a journal, the app refuses the deletion and leaves the account whole.

## Phase 5.19 — Unattended work, through the real screens

`scripts/work-journey.mjs` covers parts of the Execution and Memory rows of the staging matrix that had only been tested below the screen. The staging run does it first, so the account deletion that follows has to clean up all of it. CI rehearses it on real PostgreSQL.

- **Schedules:** one waits until its project allows it, runs once when two schedulers fire together, and its change waits for Apply. Pausing it cancels a waiting run.
- **Server jobs:** Pause, Resume, Stop and Retry on a job that is held in the queue. A paused or stopped job does not start when its claim is released.
- **Teams:** files and build order come back after a reload.
- **Memory:** a backup restores exactly, and joins another project switched off.
- **Isolation:** each request that showed the owner this work is replayed with another owner's valid session.

It found one fault in this candidate, never released: with a notification showing, a signed-in person's plan was drawn over the worker list, whose buttons could not be clicked.

Not covered: stopping a job that is already running, daily limits on a paid model (the replay model is free and is not metered), and external agents.

## Phase 5.20 — Stopping paid work, and spending limits

The replay model is free and is not metered, so nothing had tested a stop or a limit through the screens when money is involved. `scripts/test-spending-postgres.mjs` runs the built app against a stand-in for a paid model, on loopback, and judges by what the model saw: a stop counts when the app hangs up on it, a limit when no call arrives. The stand-in is loaded into the server by the test. The app has no setting for it, and every other outside address is refused.

- **Stop:** on a running job, on a Composer send and on a team of two, the call to the model ends.
- **Session cap and daily budgets:** each blocks the next call. A token budget that runs out between two steps ends the job there and says why. A spent cost budget keeps a due task back until it is raised.
- **Refusals:** a call the provider turns away costs nothing.

It found one fault, also in the released version: a run that failed or was stopped did not count toward the account's **session cap**, though the provider had been paid. Someone who stopped and retried could go past the cap. Jobs, Composer sends, teams and built-in agents now count each run once its model has answered or been cut off. The project's daily budget already did. `main` has had this fix since #609.

**Must be checked on the hosted site:** Vercel tells a function that the browser has gone only if the function has `supportsCancellation`, and the build does not set it. Without it, Stop in the Composer probably clears the screen while the model works on until the turn ends. Background jobs do not depend on this, because Stop reaches them through the database. Turning it on changes how the app is deployed. It should be tried on staging first, limited to `/api/agent` and `/api/private-chat`, with the cost of a stopped run recorded through `waitUntil` so that it is not lost.

Not covered: external agents (Phase 5.21), real provider prices (the limits use estimates per run), and what a provider bills for a call that was cut off.

## Phase 5.21 — Agents on someone else's server

An agent added under Settings → Agents runs on its own server and sends back changes. Only the parsing of its messages had tests. `scripts/test-external-agents-postgres.mjs` now runs the built app against a stand-in agent on loopback, through the screens.

It found these faults, all also in the released version:

- **An edit could replace a whole file with a few lines.** Agents may report only the lines they changed, and the Claude Code bridge does (`old_string` and `new_string` in its published source). Aperture staged those lines as the whole file. In the test the released behaviour then held Apply back, most likely because the one remaining line failed the checks, which is not a guard for every kind of file. They are now put in their place in the file. A change that fits nowhere, or in more than one place, is refused and named in the reply.
- **A hidden key could be overwritten.** An answer in the older `{ text, edits }` format replaced a line hidden from the agent with the word `[redacted]`.
- **Files were cut before sending.** Only the first 80 files went, and the first 80,000 characters of each, so an agent that rewrote a long file dropped its end. Every file Aperture reads for the agent now goes whole. A change to one that was too large to send is refused.
- **Paths were not checked.** Changes to `.env` or to a path outside the project were offered for review.
- **An error could look like success, and send the task twice.** After an error the task was sent again in the older format, and an error in that reply showed as "finished". A failed run now says why, in the agent's words, and the task is sent once.
- **Access tokens over 256 characters never worked.** Up to 1,000 they were cut without a word, and longer ones were refused. The limit is now 4,000. **Anyone who saved one over 256 must add the agent again.**
- **Stop only hung up.** The agent is now also told with the protocol's `session/cancel`, unless the account is gone.
- **Replies had no size limit.** One over 8 MB is now refused.

The test also covers what already worked: the token is stored encrypted, another account cannot use the agent by naming it, and a daily budget, a blocked capability, the time limit and removal are all enforced.

**Must be checked on the hosted site:** the Vercel question in Phase 5.20 applies to an external agent's Composer runs too.

Not covered: a real agent or bridge. What an agent spends is not counted, so a project with a daily limit cannot use one. An agent that asked for permission or for a file partway through got no answer (see Phases 5.23 and 5.25).

## Phase 5.22 — Live progress from an outside agent

An outside agent's reply was read to the end before any of it was shown, so a run of several minutes looked frozen. An agent that streams its reply now shows its words, plan and steps in the Composer as each one arrives. One that answers all at once looks as it did before.

- **Changes still wait for the end.** Until then the agent may replace a change or report that it failed. A run that fails halfway keeps what the agent had said and offers no change.
- **A failed step says "(failed)".** Every finished step is drawn with a tick, a failed one included.
- **An agent that asks for permission is shown as waiting.** Phase 5.23 lets you answer it.

The live test in Phase 5.21 now has its agent hold its reply halfway, and checks that its first words are on the screen and no change is offered. The Phase 5.21 build fails it.

**Must be checked on the hosted site:** that Vercel passes the progress on as it arrives. Nothing here has run there.

Not covered: background jobs, which show their result when they finish, as every job does.

## Phase 5.23 — Answering an agent that asks first

Agents such as Claude Code and Gemini CLI ask before they run a command or change a file. Aperture could not answer, so the run waited until its time was up. The Composer now shows what the agent wants to do, with the choices the agent gave, and sends the answer back.

- **The card shows the whole step.** That is the full command, or every line a change takes out or puts in, above the buttons. Characters that hide or reorder text are spelled out, and anything that looks like a key is hidden. A step of more than 100,000 characters is not offered for a yes: the agent is told no.
- **Only the person who was asked can answer.** The answer may reach another server than the one doing the run, so the card carries what is needed to pass it on, encrypted. It works for one account, one request and the choices on the card, until the run ends. It stops working if the agent is removed, the project or plan no longer allows outside agents, or the database is recovered. It is never saved with the chat.
- **With nobody there, the answer is no.** A background job turns the step down this once, never for good, and names it in its reply. A finished job can now always be opened. Before, one that changed no files had no way to show its reply.
- **Stop and the time limit** tell the agent that its open requests are cancelled, as the protocol asks.
- **A change the agent asked about is offered for review only after it says the change is made.**
- **Requests for a terminal** are refused at once instead of being left waiting. Requests for files are answered since Phase 5.25.
- **The protocol's own connection works.** An agent built with the official kit refused Aperture before, because it says everything on streams beside the requests. The simpler ways still work. This part of the protocol is a draft and may change.

`scripts/agent-permission-journey.mjs` runs all of this through the screens as part of the external agent test, on both kinds of connection. The Phase 5.22 build fails it. The same code was also run by hand against an agent built with the official kit (`@agentclientprotocol/sdk` 2.16.0), with the answer sent from a separate process.

**Know before you use it:**

- An answer has to come within the run's time, at most four minutes.
- An "always" answer is kept by the agent. Aperture cannot show it or take it back, and the card says so.
- A yes lets the agent act on its own server. Its changes to your project still wait for Apply.

**Must be checked on the hosted site:** that an answer taken by another server reaches the agent, and that the line stays open while a person decides. Aperture sends a beat every 15 seconds for that.

Not covered: a real Claude Code or Gemini CLI, and agents that take only WebSocket or HTTP/2.

## Phase 5.24 — The whole request before a connected tool writes

A change through a connected tool (an MCP server added under Settings) waits for a person to confirm it. The card showed the request as one cut-off line. Anything over 2,000 characters was cut before it was kept, so confirming it always failed.

- **The card shows every argument, by name and in full,** above the buttons, and exactly that is sent. Characters that hide or reorder text are spelled out. A request that is not valid, or is over 100,000 characters, is turned down before anyone is asked, and the agent is told why. The card that asks before a script reaches the network follows the same rules.
- **The project's settings count when you confirm.** If it has stopped allowing MCP integrations since the agent asked, nothing is sent.
- **The card says whether anything went out.** If the tool's server could not be reached, nothing did, and you can try again. If it was reached but gave no proper answer, the change may have been made: the card says so and does not offer it again. The same goes for a page that was reloaded before the answer came.
- **With nobody there, nothing is sent.** A background job's request used to disappear without a word. The agent is now told no, and the job's reply names the change. Reading still works.
- **The agent learns what you decided** with your next message. Before, it only knew that it had asked.

`scripts/connected-tool-journey.mjs` runs all of this through the screens, against a stand-in for a tool server that records what it gets. The hosted checks run it too. The Phase 5.23 build fails it.

**Know before you use it:**

- The same chat open in two tabs shows a waiting request in both. Confirming it in both sends it twice.
- A team cannot put a request to you. It says that it needs your input, and you run the task again with one builder.
- A tool's answer reaches the agent only when you press "Continue with this".

Not covered: a real MCP server on the internet.

## Phase 5.25 — An outside agent opens and changes the project's files

An agent built with the protocol's official kit got the task but not the project: the kit drops the field Aperture sends the files in, and Aperture refused every request for one. The agent can now open and write files with the protocol's own requests (`fs/read_text_file` and `fs/write_text_file`), and the task names the files there are.

- **What the agent writes waits for Apply.** During the run it can read its own changes back. The project stays as it is until you apply them.
- **The limits are those for a change it reports.** Secrets files, paths outside the project and files too large to send stay closed. The agent is told why, and its reply names what was not written. Keys are hidden when it reads a file and are back in place when you apply.
- **A change it both writes and reports is made once.** The older Claude Code adapter does both.
- **Ask mode edits nothing.** The agent is told that it may not write. A change it reports anyway used to be offered for review; it is now left out and named.
- **There is an end to it.** At most eight answers are on their way at once, and one run reads at most 20 million characters.

`scripts/agent-files-journey.mjs` runs this through the screens as part of the external agent test, on both kinds of connection. The Phase 5.24 build fails it. The same code was also run by hand against an agent built with the official kit, using the file tools from the published packages of the older Claude Code adapter and Gemini CLI.

**Know before you use it:**

- **Not every agent uses these requests.** Going by their published source, the older Claude Code adapter (`@zed-industries/claude-code-acp` 0.16.2) opens and writes through them. Gemini CLI (0.74.1) writes through them but opens most files from its own disk. The current Claude Code adapter (`@agentclientprotocol/claude-agent-acp` 0.119.2) and the Codex adapter (`@agentclientprotocol/codex-acp` 2.17.0) do not use them. All but the first still need a bridge that puts the files on their disk.
- A bridge that shows its agent another folder than `/` must translate the paths in these requests too. Aperture did not offer them before, so an existing bridge may not expect them.
- Commands the agent runs on its own server do not see these files.
- A run that is stopped, fails or runs out of time offers none of its changes, the ones it wrote included.
- The protocol has no request to list, rename or delete a file. The list goes with the task, and so do the files themselves, for bridges that read them there.
- What the agent writes counts toward the 8 MB a reply may hold.

Not covered: a real Claude Code or Gemini CLI.

## Phase 5.26 — An outside agent knows the conversation

Each message to an outside agent starts a new session with it, and the message used to go alone: "make it shorter" came with nothing to make shorter. The files went as you had last applied them, so the agent's second change to a file took the place of the first, which still waited. The agent now gets the conversation so far, and the files with the changes that wait already made.

- **The conversation.** The last messages go in full, up to 1,200 characters each, and the ones before them in short, just as Aperture's own agent gets them. Every line is marked as said earlier. Your new message comes first, since that is where agents look for their own commands.
- **Changes that wait for Apply.** The agent reads the files with them and is told which files those are. Its change to one of them holds both: the review compares it with your project, Apply settles both, and Reject brings back the first. What you typed in such a file meanwhile is there too, and where you and the change rewrote the same lines the agent gets yours.
- **Keys stay hidden**, in the conversation and in a change that waits. They are back in place when you apply.
- **A background job gets the same**, as things are when you start it.
- **You can see where it goes.** Composer says that the chat and the project's files go to this agent, and so do Settings and the privacy page. To leave the conversation out, clear the chat first; a change that still waits goes with it.
- **A bridge that reads fields** finds the conversation in `history`, next to `files`, in both `session/prompt` and `aperture.acp.v1`.

`scripts/waiting-changes.test.mjs` sends a follow-up from the editor's own code through the server's own code to an agent on a local port, and applies what comes back. `scripts/agent-files-journey.mjs` does it through the screens as part of the external agent test. The Phase 5.25 build fails it.

**Know before you use it:**

- The agent still starts anew with each message. Of what it read or ran before, it knows only what its answer said.
- The agent sees a file with the change that waits, not the text before it. To take a change back, Reject is safer than asking for it.
- If you apply the first change while a background job works on the same file, and that file hides a key, the job's change is held up with a note and has to be made by hand.

Not covered: a real Claude Code or Gemini CLI. The code you have selected and your rules for every project go along since [Phase 6.6](phase-6-agent-maturity.md).

## Phase 5.27 — The first run on real hosting

A staging site on free Vercel and Neon plans, with a separate deletion journal, ran the tools from Phase 5.18 on 2026-12-23. The acceptance run, the backup and restore, and the load steps up to 100 people passed. So did the upgrade from the released version (Phase 5.17), with both versions run on a test machine against the hosted database. It answers what earlier phases left for the hosted site:

- **Live progress (5.22) and answers to an agent that asks (5.23)** work there, checked with the stand-in agent at a public address.
- **Stop (5.20, 5.21) did not.** The agent was still working ten seconds after Stop in the Composer. `/api/agent` and `/api/private-chat` now have `supportsCancellation`, and `waitUntil` keeps them alive to tell the agent and record the cost. With it the same checks pass, and a stand-in model in the private chat saw the hang-up at once.

At 100 people, 4 of 5,286 requests failed. The log shows the smallest free database giving no connection within five seconds. That is under the 1% limit, but production needs a connection limit chosen for its own database.

Not covered: a real model provider or agent, billing, connected tools, email, sign-in with Google or X, and the database host's own backups.

## Phase 5.28 — Fit for Grok's hosting

The live site runs on Grok's hosting. On 2026-12-23 Grok told the owner that the site's database has no export and no restore, and that a project cannot set secret server settings of its own. The owner chose to fit this version to that.

- **Account deletion** works there without the independent journal of Phase 5.10, which would otherwise have refused every deletion. [deletion-journal.md](deletion-journal.md) says what that gives up. The staging rehearsal now also deletes an account as on that host.
- **Recurring tasks** cannot run there: they need `APERTURE_SCHEDULE_SECRET` and a timer. Settings says the scheduler is not configured, and none can be made.
- **Saved keys** stay encrypted under the host's own sign-in secret, as in 0.54.8, since `APERTURE_SECRETS_KEY` cannot be set.

**Still open:** publishing there applies 26 migrations with no backup to return to. Each file is one transaction, so a file that fails changes nothing, but the ones before it stay. The upgrade rehearsal shows the released version still working on the new schema, so publishing the previous version again is the way back for the app. Nothing brings back data that is lost.

## Outstanding decisions and blockers

- **Sandbox security reconciliation:** #541 is incorporated into the Phase 5.2 candidate, preserving migration 0025 and its source ancestry. The original and integration PRs remain open and untouched. The subsequent Phase 5.4 CI passed; real browser/hosted staging exercise and security review remain release gates.
- **Alternative proposals:** reconciled in Phase 5.5 without merging the incompatible branch histories. No unrelated open PRs are included. The two original alternative drafts remain untouched.
- **Key rotation blocker:** Phase 5.3 provides the inventory, compare-and-swap sweep and operator audit. Hosted CI, production-equivalent PostgreSQL rehearsal, restore verification and explicit approval are still required; no production key or stored user content has been changed. Review legacy plaintext and the content last-four hint separately. Continue to verify owner and project checks, policy precedence, background retry fencing, recurring-task budget and concurrency enforcement, and no server-only dependencies leaking into the browser bundle.
- **Workspace sync:** Phase 5.4 fences asynchronous workspace-save/project-switch responses and prevents cross-project local-state adoption. Validate real signed-in switch, import, conflict, sign-out and slow network flows in staging; project-local history persistence remains a separate feature.
- Repeat the combined migration upgrade on a disposable database with production-equivalent PostgreSQL configuration; back up the production database and validate restore before scheduling deployment. Existing live data and configuration have not been touched.

## Release acceptance

- [ ] Full candidate CI, replay demo, launch smoke, accessibility and action bundle jobs all green.
- [x] Independent security/alternative branch decisions and targeted integrated tests documented.
- [ ] PostgreSQL multi-connection deletion-fence job passes on the latest candidate; review pseudonymous digest retention/restore and signed-in re-registration.
- [ ] Distributed cancellation and external side-effect boundaries rehearsed with real test sessions, worker instances and billing stubs; confirm support/ambiguity reconciliation and drain old billing writers before rollout.
- [ ] Fresh database and upgrade from the current released schema, including reconciled migration 0025, validated; backup and recovery plan verified in staging.
- [ ] Signed-in staging: two isolated owners with same-name projects, different autonomy settings, jobs paused/resumed/stopped/retried, schedules and budgets enforced, teams and memory backup/restore, receipt isolation on reload and after a project switch.
- [ ] Confirm release version and release notes using AGENTS.project.md; version bump, tag and publishing deliberately deferred.
- [ ] Review cumulative PR versus current main again, obtain maintainer approval, then coordinate merge/deployment and existing stacked drafts.
- [ ] Post-deploy health/version and launch checks; verify the release and action builds.

A draft integration branch is not a production release. No production data, main branch, tags, deployments or existing draft state are changed by this audit.
