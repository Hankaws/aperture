# Phase 5 — Integration and release gate

Status: **draft integration candidate; do not merge or deploy yet.**  
Baseline audit: 2026-12-22. Main snapshot: `2b788225926c9289c7a4d1fa9771c621c24d428c`.  
Development stack tip: [#578](https://github.com/Hankaws/aperture/pull/578) at `df46015d866fccadaf7c0b751ab228d8e02ff3b3`.

## Candidate scope

The linear development stack contains 28 draft pull requests, 377 commits ahead of the audited main (zero behind), and 133 changed files before this stabilization patch. The integration branch carries that exact tip and the stabilization patch; it does not modify or close original branches. Earlier drafts are not independently merged on top of the integration candidate.

| Pull request | Change | CI at audited head |
| --- | --- | --- |
| [#542](https://github.com/Hankaws/aperture/pull/542) | feat(agent): add configurable workspace autonomy modes | [success](https://github.com/Hankaws/aperture/actions/runs/50873422200) |
| [#544](https://github.com/Hankaws/aperture/pull/544) | feat(projects): expose project rename and autonomy controls | [success](https://github.com/Hankaws/aperture/actions/runs/50877418149) |
| [#547](https://github.com/Hankaws/aperture/pull/547) | feat(agent): isolate background jobs by project | [success](https://github.com/Hankaws/aperture/actions/runs/50788583513) |
| [#548](https://github.com/Hankaws/aperture/pull/548) | feat(agent): pause and resume queued jobs | [success](https://github.com/Hankaws/aperture/actions/runs/50788593909) |
| [#549](https://github.com/Hankaws/aperture/pull/549) | fix(agent): scope execution consent to projects | [success](https://github.com/Hankaws/aperture/actions/runs/50788606917) |
| [#550](https://github.com/Hankaws/aperture/pull/550) | feat(agent): add project activity dashboard and job retry | [success](https://github.com/Hankaws/aperture/actions/runs/50788617555) |
| [#552](https://github.com/Hankaws/aperture/pull/552) | feat(agent): add durable job lifecycle audit events | [success](https://github.com/Hankaws/aperture/actions/runs/50871161072) |
| [#553](https://github.com/Hankaws/aperture/pull/553) | feat(agent): show durable project activity timeline | [success](https://github.com/Hankaws/aperture/actions/runs/50788638676) |
| [#554](https://github.com/Hankaws/aperture/pull/554) | feat(agent): add project execution capability policies | [success](https://github.com/Hankaws/aperture/actions/runs/50871168765) |
| [#559](https://github.com/Hankaws/aperture/pull/559) | [Phase 3.4] Audit project execution permission changes | [success](https://github.com/Hankaws/aperture/actions/runs/50851052498) |
| [#560](https://github.com/Hankaws/aperture/pull/560) | [Phase 3.5] Enforce project execution budgets | [success](https://github.com/Hankaws/aperture/actions/runs/50852982527) |
| [#561](https://github.com/Hankaws/aperture/pull/561) | [Phase 3.6] Recover from transient project model refusals | [success](https://github.com/Hankaws/aperture/actions/runs/50857403719) |
| [#562](https://github.com/Hankaws/aperture/pull/562) | [Phase 3.7] Schedule recurring autonomous project tasks | [success](https://github.com/Hankaws/aperture/actions/runs/50861462711) |
| [#563](https://github.com/Hankaws/aperture/pull/563) | [Phase 3.8] Add project agent notifications in Composer | [success](https://github.com/Hankaws/aperture/actions/runs/50865064591) |
| [#564](https://github.com/Hankaws/aperture/pull/564) | [Phase 4.0] Coordinate dependent Composer builders and scoped reviewers | [success](https://github.com/Hankaws/aperture/actions/runs/50868337897) |
| [#565](https://github.com/Hankaws/aperture/pull/565) | [Phase 4.1] Save and reuse project agent teams | [success](https://github.com/Hankaws/aperture/actions/runs/50871250124) |
| [#566](https://github.com/Hankaws/aperture/pull/566) | [Phase 4.2] Share project memory across agent teams | [success](https://github.com/Hankaws/aperture/actions/runs/50874884898) |
| [#567](https://github.com/Hankaws/aperture/pull/567) | [Phase 4.3] Review agent lessons before saving shared project memory | [success](https://github.com/Hankaws/aperture/actions/runs/50878745656) |
| [#568](https://github.com/Hankaws/aperture/pull/568) | [Phase 4.4] Integrate deterministic task-aware project memory | [success](https://github.com/Hankaws/aperture/actions/runs/50976466516) |
| [#570](https://github.com/Hankaws/aperture/pull/570) | [Phase 4.5] Memory intelligence foundation | [success](https://github.com/Hankaws/aperture/actions/runs/50976561215) |
| [#571](https://github.com/Hankaws/aperture/pull/571) | [Phase 4.5.1] Interactive project memory review | [success](https://github.com/Hankaws/aperture/actions/runs/50977218432) |
| [#572](https://github.com/Hankaws/aperture/pull/572) | [Phase 4.6] Memory provenance and reversible archiving | [success](https://github.com/Hankaws/aperture/actions/runs/50979173453) |
| [#573](https://github.com/Hankaws/aperture/pull/573) | [Phase 4.6.1] Server project memory retrieval analytics | [success](https://github.com/Hankaws/aperture/actions/runs/50980282103) |
| [#574](https://github.com/Hankaws/aperture/pull/574) | [Phase 4.6.2] Project memory review dashboard | [success](https://github.com/Hankaws/aperture/actions/runs/50989411836) |
| [#575](https://github.com/Hankaws/aperture/pull/575) | [Phase 4.7] Composer memory context transparency | [success](https://github.com/Hankaws/aperture/actions/runs/50993453193) |
| [#576](https://github.com/Hankaws/aperture/pull/576) | [Phase 4.7.1] Memory context receipts | [success](https://github.com/Hankaws/aperture/actions/runs/50994915498) |
| [#577](https://github.com/Hankaws/aperture/pull/577) | [Phase 4.8] Portable memory backups and conflict-safe restoration | [success](https://github.com/Hankaws/aperture/actions/runs/51001870856) |
| [#578](https://github.com/Hankaws/aperture/pull/578) | [Phase 4.9] Background and scheduled memory receipts | [failure](https://github.com/Hankaws/aperture/actions/runs/51020157661) |

All 28 Export guard and Changelog line checks passed at their audited heads. The first 27 CI runs passed; #578 failed only its browser replay-demo job after passing typecheck, lint, formatting, unit tests, accessibility, launch, and both action bundle jobs.

## Stabilization patch

The replay browser demo starts on a disposable local workspace and edits a file as the background task runs. The sync controller assigns a project ID after its first save. Strict project-ID filtering introduced in #578 can hide the older unassigned run. Preserve an opaque browser-local workspace instance ID across first save and reload; reset it on a new demo, local import, or remote adoption. New unassigned runs can still be reviewed in that same instance after saving, never in a different same-name workspace. The model-turn guard still requires the exact original project scope. No receipt is synthesized or migrated into a newly assigned project.

Validation of the patch: 98 targeted Node tests; isolated desktop/mobile Playwright fixture using real background runner, cards, receipt components and mocked service/workspace state, including unsaved-to-saved review and no new-scope automatic request; one full ordered PGlite schema upgrade test seeding two prior-version workspaces and jobs (same project names, distinct owners, preserved files, revisions and history; wrong-owner and invalid receipt constraints rejected). Full repository CI on this integration draft remains required; the fixture does not replace the actual replay demo.

## Migration inventory

Current main has migrations 0001–0024; the candidate adds 0026–0039 (14 files). The 0025 slot belongs to a separate security draft, not this candidate. Do not renumber, edit applied migrations, or deploy a partial set.

| Range | Scope |
| --- | --- |
| 0026–0029 | Autonomy, job payloads, projects, pause/resume |
| 0030–0033 | Job events, execution policies, policy history, budgets |
| 0034–0036 | Recurring schedules, notification reads, project teams |
| 0037–0039 | Project memory, retrieval stats, job receipts |

## Outstanding decisions and blockers

- **Security:** reconcile independent [#541](https://github.com/Hankaws/aperture/pull/541) (14 commits from audited main, CI green, migration 0025) with project-scoped approvals in #549 and later policy/budget changes. Compare overlapping sandbox validation, exact execution scope, approval consumption, and concurrent replay behavior. Do not silently drop #541 or claim feature parity; the security draft is not in this candidate.
- Compare alternative [#551](https://github.com/Hankaws/aperture/pull/551) (CI green) with #552, and [#569](https://github.com/Hankaws/aperture/pull/569) (CI failed) with the subsequent lifecycle path #570–#572. They are outside the selected linear chain; verify equivalence or consciously exclude them. Other unrelated open PRs are out of scope.
- Audit encrypted storage and key rotation coverage for the new project/job/memory fields; verify owner and project checks, policy precedence, background retry fencing, recurring-task budget and concurrency enforcement, and no server-only dependencies leaking into the browser bundle.
- Review asynchronous workspace-save/project-switch races, particularly first-save responses that arrive after another workspace opens.
- Repeat the combined migration upgrade on a disposable database with production-equivalent PostgreSQL configuration; back up the production database and validate restore before scheduling deployment. Existing live data and configuration have not been touched.

## Release acceptance

- [ ] Full candidate CI, replay demo, launch smoke, accessibility and action bundle jobs all green.
- [ ] All independent security/alternative branch decisions and integrated security tests documented.
- [ ] Fresh database and upgrade from the current released schema, including reconciled migration 0025, validated; backup and recovery plan verified in staging.
- [ ] Signed-in staging: two isolated owners with same-name projects, different autonomy settings, jobs paused/resumed/stopped/retried, schedules and budgets enforced, teams and memory backup/restore, receipt isolation on reload and after a project switch.
- [ ] Confirm release version and release notes using AGENTS.project.md; version bump, tag and publishing deliberately deferred.
- [ ] Review cumulative PR versus current main again, obtain maintainer approval, then coordinate merge/deployment and existing stacked drafts.
- [ ] Post-deploy health/version and launch checks; verify the release and action builds.

A draft integration branch is not a production release. No production data, main branch, tags, deployments or existing draft state are changed by this audit.
