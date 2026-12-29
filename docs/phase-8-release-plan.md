# Phase 8.6 — Owner-approved merge, deploy, rollback, version and publish plan

> **WRITTEN PLAN ONLY — NOTHING EXECUTED WITHOUT OWNER APPROVAL.**
> Nothing in this slice merges, deploys, rolls back, bumps a version, makes a tag, publishes a
> GitHub release or publishes to npm. Every step below is a proposal for the owner to carry out,
> or to have carried out, one step at a time, after approving it.

This plan builds on the earlier Phase 8 slices: the security and privacy audit (8.1), the recovery
exercise and proposed RPO/RTO (8.2, [phase-8-recovery-rpo-rto.md](phase-8-recovery-rpo-rto.md)),
alerting and runbooks (8.3, [phase-8-incident-support-runbooks.md](phase-8-incident-support-runbooks.md)),
local load and soak checks (8.4, [phase-8-load-soak.md](phase-8-load-soak.md)) and the release
candidate review (8.5, [phase-8-release-candidate.md](phase-8-release-candidate.md)). It also uses
what the repository already says about the live site ([live-site.md](live-site.md)), nightly copies
([backup.md](backup.md)) and staging ([staging.md](staging.md)).

Legacy Paddle stays inactive, and live commercial sales stay disabled by default. The Phase 7 Polar
stack is not part of this release.

## The gate check

`src/lib/ops/release-plan.ts` and `scripts/release-plan-check.ts` check a readiness record and the
merge order, offline:

```sh
node --experimental-strip-types scripts/release-plan-check.ts
node --experimental-strip-types scripts/release-plan-check.ts --json
node --experimental-strip-types scripts/release-plan-check.ts --record plan.json --json
```

- Without `--record`, it uses the Phase 8 stack as it stands, with no gate recorded as done.
- `--record` reads a JSON file `{ "gates": { ... }, "prs": [ ... ] }`. A gate counts as done only
  when it is exactly `true`; a missing value, `"true"` or `1` is missing.
- Gates: owner approval, CI green, backup verified, staging verified, live dependency advisory
  check done, rollback target recorded, version chosen, release notes reviewed.
- Merge order: every pull request's base comes before it, no cycles, no pull request listed twice,
  no draft or unapproved pull request, and never #290 or a pull request whose title says do not
  merge. The Phase 7 pull requests (#688, #691, #697, #698, #699) are refused as a separate stack.
- Exit 0 when ready, 1 when blocked, 2 when the arguments or the record could not be read. The
  exit code is set with `process.exitCode`.
- It writes nothing and contacts nothing.

On 25 December 2026, with no record, it answered **BLOCKED**: all eight gates missing, and #700,
#701, #703, #704, #705 and #706 still drafts and not approved for merging.

## 1. Merge order and branch plan

The Phase 8 stack, each pull request built on the one before:

| Order | Pull request | Head branch | Base branch |
| --- | --- | --- | --- |
| 1 | #700 Phase 8.1 security and privacy audit | `feat/phase-8-1-security-privacy-audit` | `main` |
| 2 | #701 Phase 8.2 recovery exercise, RPO/RTO | `feat/phase-8-2-recovery-rpo-rto` | `feat/phase-8-1-security-privacy-audit` |
| 3 | #703 Phase 8.3 alerting and runbooks | `feat/phase-8-3-alerting-runbooks` | `feat/phase-8-2-recovery-rpo-rto` |
| 4 | #704 Phase 8.4 local load and soak checks | `feat/phase-8-4-load-soak-checks` | `feat/phase-8-3-alerting-runbooks` |
| 5 | #705 Phase 8.5 release candidate review | `feat/phase-8-5-release-candidate-review` | `feat/phase-8-4-load-soak-checks` |
| 6 | #706 Phase 8.6 release plan (this slice) | `feat/phase-8-6-release-plan` | `feat/phase-8-5-release-candidate-review` |

Proposed way, for the owner to decide:

1. Merge from the bottom up. Before merging a stacked pull request, retarget the next one to
   `main` only after its base has landed, so no pull request is merged into a branch that is not
   `main` by mistake. Or merge the top of the stack into `main` once, which brings every slice
   below it, if the owner prefers one merge.
2. Each merge is a normal merge by the owner. No force-push, no admin bypass.
3. #290 ("DO NOT MERGE: add GitHub Sponsors funding file") is never merged.
4. The Phase 7 Polar stack (#688 → #691 → #697 → #698 → #699) stays completely separate. It is not
   on `main`, it is not in this release, and its billing stays disabled by default unless the owner
   approves it separately.

## 2. Pre-merge and pre-deploy gates

All of these are recorded before the owner is asked to approve:

- **CI green** on the top of the stack:
  - `typecheck · lint · test`
  - `upgrade from the released version (PostgreSQL 16)` and `upgrade to this version and back (PostgreSQL 16)`
  - `encrypted backup and restore (PostgreSQL 16)`, `account deletion fence (PostgreSQL 16)`, `background work across servers (PostgreSQL 16)`
  - `accessibility audit (WCAG 2.2 AA, text size, contrast)`
  - `Aperture Agent Check (bundle + this PR)`, `setup, tests and Agent Check (Windows)`, `setup, tests and Agent Check (macOS)`
  - `Aperture Bot (bundle)`, `end to end (replay demo)`, `launch smoke (signed-in visitor)`
  - `Pull request adds a changelog line`, `Grok export did not delete source`
- **Release candidate review:** `node --experimental-strip-types scripts/release-candidate-check.ts --base v0.56.1`
  with no blocking finding.
- **Live dependency advisories:** a live `npm audit` against the registry, or GitHub's dependency
  alerts. The offline `npm audit --offline` in 8.5 does not count.
- **Staging:** the candidate pushed to the `staging` branch, and the Staging workflow green with
  acceptance not saying `NOT TESTED`, and `Staging backup and restore passed.` ([staging.md](staging.md)).
- **Backup:** the newest nightly copy exists, is recent, and opens with the owner's key
  ([backup.md](backup.md)). Its day is written down.
- **Rollback target:** the version the live site runs now, from `/api/health`, and its tag
  (`v0.56.1` today).
- **Owner sign-off items**, each still open:
  - the next version number;
  - the proposed RPO of 30 hours and RTO of 4 hours (8.2);
  - the proposed alert thresholds (8.3);
  - the proposed load budgets (8.4);
  - whether to add `engines.node` (the one warning from 8.5; `^22.13.0` is proposed in #754);
  - whether `aperture-agent-check` is published, if it changed.

## 3. Deploy sequence

The live site [aperturesais.grok.me](https://aperturesais.grok.me) is published from the original
chat in Grok App Builder in which it was made ([live-site.md](live-site.md)). The build runs
`npm run build`, which ends with `npm run db:migrate` (`scripts/migrate.mjs`): pending files in
`migrations/` are applied, each once, in its own transaction. From `v0.56.1` to this candidate no
migration changed.

1. **Backup first.** Confirm the newest nightly copy, and write down its day and the live version.
2. **Migrations.** If the release adds migrations, confirm they only add (no dropped table or
   column), as 0.56.1's did. They run on publish.
3. **Publish the approved version** from its tag, from the original chat in Grok App Builder.
   Never press Unpublish.
4. **Check `/api/health`:**

   ```sh
   node --experimental-strip-types scripts/health-probe.ts --url https://aperturesais.grok.me/api/health
   ```

   It should answer ok, with the new `version`, the same `since` as before, and no "A migration
   has not run".
5. **Smoke checks:** sign in, open and save a project, send a bot message, and open a public pull
   request check (`/check`). Neither Site watch nor the Release check signs in, so these are done
   by hand.
6. **Release check:** `npm run -s release:verify` after the GitHub release and builds are out.

## 4. Rollback plan

**Decision triggers** (from [phase-8-incident-support-runbooks.md](phase-8-incident-support-runbooks.md)
and [live-site.md](live-site.md); thresholds are proposals):

- `/api/health` degraded or down, or the probe pages: the site is down, the database cannot be
  reached, a migration has not run, or saved projects cannot be opened.
- Elevated 5xx: proposed warn at 1%, page at 5%.
- Sign-in broken, or a data integrity problem: people can lose work or see somebody else's.
- `since` shows a new date (an empty new database).

**App rollback:**

1. Prefer a repair forward when people can still work and the cause is clear.
2. Otherwise go back: publish the previous known-good release from its tag (`v0.56.1` for this
   release), from the original chat in Grok App Builder. Code goes back; the database does not.
   [live-site.md](live-site.md#it-broke-after-publishing) lists what going back loses for each pair
   of versions. Do not go back to 0.55.0 or older.
3. The live site is not on Vercel, so a Vercel rollback does not apply to it. If a staging copy is
   hosted on Vercel, its previous deployment can be promoted there instead.
4. If people can lose work or see somebody else's, close the site first
   ([live-site.md](live-site.md#close-the-site)).

**Database safety:**

- Migrations only add, so an older version keeps working on the newer database.
- Never drop data, never empty or recreate the database, and never press Unpublish.
- Restore from the pre-deploy nightly copy only when data is lost or unreadable and the host
  cannot bring it back, following [backup.md](backup.md#put-a-copy-back) and
  [phase-8-recovery-rpo-rto.md](phase-8-recovery-rpo-rto.md). The proposed RPO and RTO are not
  approved yet.

**After a rollback:** run the health probe and the smoke checks again, and write the incident note:
when it began, who noticed, what it was, what ended it, and what would have shown it sooner.

## 5. Version, tag, and GitHub and npm publish

All gated on the owner's approval.

1. **Version.** The owner chooses the next version. The root app is `aperture@0.56.1` today.
   `packages/agent-check` (`aperture-agent-check@1.1.0`) has its own version and changes only if
   that package changed.
2. **Changelog.** Move the entries under `## Unreleased` in `CHANGELOG.md` under a new
   `## X.Y.Z - YYYY-MM-DD` heading, and add `docs/releases/X.Y.Z.md`, as earlier releases did.
   `npm run release-notes -- X.Y.Z` prints the notes for a version from `CHANGELOG.md`. The draft
   from `node --experimental-strip-types scripts/release-candidate-check.ts --draft-notes` is the
   starting point.
3. **Merge** the version change to `main` through a pull request, with CI green.
4. **Tag and GitHub release.** The repository's way is `npm run release:publish -- --dry-run`
   first, which shows the plan and changes nothing, or the "Publish release" workflow with
   "Publish" unticked. It makes the GitHub release `vX.Y.Z` on the release's merge commit with
   `docs/releases/X.Y.Z.md`, builds Agent Check and Aperture Bot when what they bundle changed, and
   makes the `agent-check-vX.Y.Z` tag when the npm package is new. Only after approval is it run
   for real.
5. **npm.** `aperture-agent-check` is published by `.github/workflows/publish-agent-check.yml`
   when an `agent-check-v*` tag is pushed, and only if the tag matches
   `packages/agent-check/package.json`. Before that, `npm publish --dry-run` in
   `packages/agent-check` shows what would go out. It is published only if it changed and the
   owner approves.
6. **Verify:** `npm run -s release:verify`.

## 6. Post-release verification and monitoring window

For 24 to 72 hours after the deploy:

- **Health:** `scripts/health-probe.ts --url https://aperturesais.grok.me/api/health` at a regular
  cadence, for example every 5 minutes if an outside monitor is set up (none is today; that waits
  for the owner). Otherwise check by hand several times a day, and run **Actions → Site watch →
  Run workflow** to look now.
- **Errors and logs:** look for `[db]`, `[health]`, `[auth]` and `[secrets]` lines, 5xx answers,
  and "Site watch" or "Release check" issues.
- **Nightly copies:** the next nightly copies succeed.
- **Support:** watch "Report a problem" issues and messages; use the support checklist in
  [phase-8-incident-support-runbooks.md](phase-8-incident-support-runbooks.md).
- **Communication:** if something went wrong for people, say what happened and what to do.

## Not done here

No merge, deploy, rollback, version bump, tag, GitHub release or npm publish was carried out.
Staging, the live site and the live registry were not contacted.
