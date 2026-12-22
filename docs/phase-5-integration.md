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

Validation: 206 locally available targeted Node tests passed (195 integration tests and 11 rate-limit tests). PGlite tests cover trigger inventory, late writes, rate-counter and identity rejection, no ledger after rollback, new account/visitor behavior, independent owners, and claim monitoring. Embedded PGlite alone does not establish that distinct database connections contend correctly. The new isolated PostgreSQL 16 CI job applies every migration from empty and from the 0001–0024 released-schema fixture, then checks two real concurrent connections, both write/deletion orderings, rollback and owner isolation. The script refuses non-loopback targets or databases not named `aperture_fence_test` and creates only randomly named test schemas. Its PostgreSQL execution and full hosted CI are pending; the local environment has no PostgreSQL service. The actual production-equivalent restore and signed-in acceptance remain required.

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
- [ ] Distributed cancellation and external side-effect boundaries rehearsed with real test sessions, worker instances and billing stubs.
- [ ] Fresh database and upgrade from the current released schema, including reconciled migration 0025, validated; backup and recovery plan verified in staging.
- [ ] Signed-in staging: two isolated owners with same-name projects, different autonomy settings, jobs paused/resumed/stopped/retried, schedules and budgets enforced, teams and memory backup/restore, receipt isolation on reload and after a project switch.
- [ ] Confirm release version and release notes using AGENTS.project.md; version bump, tag and publishing deliberately deferred.
- [ ] Review cumulative PR versus current main again, obtain maintainer approval, then coordinate merge/deployment and existing stacked drafts.
- [ ] Post-deploy health/version and launch checks; verify the release and action builds.

A draft integration branch is not a production release. No production data, main branch, tags, deployments or existing draft state are changed by this audit.
