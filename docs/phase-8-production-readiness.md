# Phase 8 — Production readiness, release and adoption

Phase 8 follows the handover of 22 December 2026: an independent security and privacy review, a recovery exercise with documented RPO and RTO, alerting and incident procedures, load checks, a release candidate comparison, and an owner-approved release plan. Nothing here merges, deploys, publishes, tags or changes production. Each slice is a draft pull request for review.

The Phase 7 Polar stack (#688 → #691 → #697 → #698 → #699) is still in draft and is not on `main`. Phase 8 starts from `main`, so it does not depend on those drafts. Live commercial sales stay off, and legacy Paddle stays inactive unless every Paddle setting is present.

| Slice | What | State |
| --- | --- | --- |
| 8.1 | Security and privacy audit, held as offline checks, with the gaps it found fixed | Draft PR |
| 8.2 | Recovery exercise on disposable databases, with measured and documented RPO/RTO | Draft PR |
| 8.3 | Alerting, monitoring, health and incident/support runbooks | Draft PR |
| 8.4 | Load and soak checks that run locally, with recorded limits | Draft PR |
| 8.5 | Release candidate comparison, dependency and reproducibility review, release notes draft | Draft PR |
| 8.6 | Owner-approved merge, deploy, rollback, version and publish plan (written, not carried out) | Draft PR |
| 8.7 | Documentation, contributor onboarding, demo and positioning, grounded in verified behaviour | Draft PR |
| 8.8 | Privacy-appropriate product measures, designed only; collection waits for owner approval | Draft PR |

## What `main` already has

- **Security and privacy:** encrypted keys and content at rest, redaction before a send, script-only sandboxed frames, the closed sandbox environment, `__Host-` session cookies, sibling-site request checks, rate limits and caller checks on server functions, and the privacy, security and terms pages.
- **Backup and recovery:** nightly encrypted copies ([backup.md](backup.md)), the disaster recovery gate ([disaster-recovery.md](disaster-recovery.md)), the deletion journal, isolated restore replay and the runtime recovery guard. No RPO or RTO is approved or measured yet.
- **Alerting and health:** `/api/health`, "Site watch" (opens an issue, but GitHub can start it hours late), the daily release check, and [live-site.md](live-site.md), which says how the owner hears about an outage.
- **Load:** `scripts/staging-load.mjs` and `scripts/load-agents.mjs` (merged in #694) put many people on a built app. They are not yet tied to a readiness record.
- **Release:** release notes, publish and verify scripts, and the release workflows.

## Phase 8.1 — Security and privacy audit

`src/lib/security/production-readiness.test.ts` runs with `npm test` and reads only the repository and pure functions. It holds these promises:

- The deployment lets only this app and Grok frame it, sends `nosniff`, and keeps the header route from ending routing (`continue: true`).
- Every frame that shows or runs a project's page is `sandbox="allow-scripts"`, without `allow-same-origin`, top navigation, popups or forms.
- A server verify run gets only `CI`, `NODE_ENV`, `NPM_CONFIG_AUDIT` and `NPM_CONFIG_FUND`.
- The visitor cookie, the session cookies and the GitHub state cookie are `HttpOnly` and `SameSite=Lax`, and session cookies use the `__Host-` prefix.
- `/api/health` answers with its known fields only.
- A nightly copy leaves sign-in tokens, saved keys, the GitHub token, connected tools and sessions behind.
- GitHub connect returns only to a path on this site.
- Putting a copy back is refused unless the site is closed for it, and the repository's close switch is off.
- The site's counts are a day, an event and a number, and nothing is counted when the browser asks not to be tracked.
- No `.env` file or private key is committed.
- No workflow uses `pull_request_target` or `write-all`, and every workflow that runs on pull requests starts from read-only contents.
- Legacy Paddle stays closed unless every Paddle setting is present.

**Fixed in this slice:**

- **Signed-out addresses were stored in plain text.** A public pull request check, and a pull request card in a chat, limited a signed-out visitor by `ip:<address>` in `rate_limit_counts`, which every server copy shares, for up to half an hour. The address is now kept only as `ip:` and 32 hex characters of an HMAC under this server's secrets key, so each address is still counted apart and the stored value does not show the address. The privacy page says so.
- **Two response headers were missing.** The deployment now sends `Referrer-Policy: strict-origin-when-cross-origin`, so another site learns this site's origin and not the page (a `/check` link names a pull request), and `Permissions-Policy: camera=(), microphone=(self), geolocation=()`: nothing in the app uses the camera or the location, and only this site's own pages may ask for the microphone, which the button beside a bot's message box needs. `vite preview` does not apply Vercel's routes, so both are confirmed on a deployment, like the framing policy.

**Not covered here:** an independent human review, a penetration test, the framing and new headers on the live deployment, and dependency advisories (8.5). Server-function rate limits and caller checks stay with `server-fn-limits.test.ts`.

## Phase 8.2 — Recovery exercise

`src/lib/backup/recovery-exercise.ts` and `scripts/recovery-exercise.ts` restore a nightly copy into a fresh database in memory, replay deletions from a disposable journal, and measure the steps. [phase-8-recovery-rpo-rto.md](phase-8-recovery-rpo-rto.md) records the drill, its measurements and the proposed RPO and RTO, which wait for the owner.

## Phase 8.3 — Alerting, monitoring and runbooks

`src/lib/ops/health-alerts.ts` judges one `/api/health` answer, with what a monitor counted around it (response time, share of 5xx, availability), the age of the last nightly copy, and whether a close was planned. Each finding gets `ok`, `warn` or `page` and the runbook section to follow. It passes on only known fields and fixed words. `scripts/health-probe.ts` runs it on a file, on stdin or on one request to `--url`, and exits 1 when it pages (or on `warn` with `--fail-on warn`). `/api/health` is unchanged.

[phase-8-incident-support-runbooks.md](phase-8-incident-support-runbooks.md) writes down what watches the site today and how late it can be, the severity levels and triage, and what to do for health, database and 5xx problems, a missed nightly copy and the restore lock, a failed account deletion, and sign-in, provider key or webhook outages, with a support checklist. The thresholds are proposals. No outside monitoring account or alert destination is set up; that waits for the owner.

## Phase 8.4 — Local load and soak checks

`src/lib/ops/load-soak-run.ts` and `scripts/load-soak-check.ts` run a burst and several soak rounds on a disposable database in memory (PGLite): concurrent rate-limit counts, project saves and reads, bot chat writes and reads, background job starts racing for one account's slots, and `/api/health` reports. `src/lib/ops/load-soak.ts` sums up p50, p95 and p99 latency, the error rate, throughput and memory growth over the soak, and checks them against proposed budgets, together with the rate-limit and job-slot limits. The check takes no database address, refuses any target that is not on this computer, and makes no network calls. [phase-8-load-soak.md](phase-8-load-soak.md) records the local measurements, which are not production capacity, and what still needs a run on staging with PostgreSQL.

## Phase 8.5 — Release candidate review

`src/lib/ops/release-candidate.ts` and `scripts/release-candidate-check.ts` compare the last release tag with a candidate ref, list the changed migrations, auth and security, billing, workflow, public package and dependency files, check that `package.json` and `package-lock.json` agree, that no dependency is a git, URL or wildcard spec, and that every locked registry package has an integrity hash, look at `engines`, install scripts, licenses and the publishable packages, and draft release notes from the Unreleased part of `CHANGELOG.md`, marked DRAFT with the version TBD. It reads only the repository and its git history. [phase-8-release-candidate.md](phase-8-release-candidate.md) records the run from `v0.56.1` to Phase 8.4: no blocking findings, one warning (no `engines.node`), and the draft notes.

## Phase 8.6 — Release plan

[phase-8-release-plan.md](phase-8-release-plan.md) is a written plan only: the merge order of the Phase 8 stack (#700 → #701 → #703 → #704 → #705 → #706, with the Phase 7 Polar stack kept separate), the gates before a merge or deploy, the deploy sequence, the rollback plan, the version, tag and publish steps, and a 24 to 72 hour watch afterwards. `src/lib/ops/release-plan.ts` and `scripts/release-plan-check.ts` check a readiness record and the merge order offline, and stay blocked without the owner's approval. Nothing was merged, deployed, tagged or published.

## Phase 8.7 — Documentation, contributor onboarding, demo and positioning

[phase-8-adoption-demo-positioning.md](phase-8-adoption-demo-positioning.md) says what Aperture does today (the editor, Aperture Bot, and Agent Check as a command, GitHub Action, MCP tool and public pull request check), where each part runs, and what it does not claim: paid plans are not sold, and the Phase 7 Polar work is not on `main`. It gives a local demo whose commands and output were run on this branch, including Agent Check on a change that breaks a test, one that skips a test, and a good change, and maps the documents. [CONTRIBUTING.md](../CONTRIBUTING.md) now lists the checks to run, the changelog, server-function limit and `process.exit(0)` rules, pull request hygiene, and where to start.

`src/lib/ops/doc-claims.ts` and `scripts/doc-claims-check.ts` check the documents offline: every relative link leads to a file in the repository, every `npm run` script exists in `package.json`, every `scripts/...` path exists, and what the checked documents say of the paid plans fits `paidPlansForSale`. On this branch it passes with no findings.

## Phase 8.8 — Product measures (design only)

[phase-8-product-measures.md](phase-8-product-measures.md) designs measures in five families: check detection, false positives, completion, latency and reliability. It is design only: no collection is enabled or wired, and collection waits for the owner's approval. It lists what is never collected (code, diffs, prompts, AI responses, file paths, repository names, commit messages, emails, usernames, user IDs, raw IP addresses, device fingerprints, and third-party analytics scripts or cookies), proposes daily UTC buckets, suppressing cells under k = 10, and keeping aggregates for 90 days, and requires the privacy page to be updated before any collection starts. It ends with the owner's approval checklist.

`src/lib/ops/product-measures.ts` and `scripts/product-measures-check.ts` check the proposed catalog and any proposed aggregate cell offline, and fail closed if collection is on without the owner's explicit approval or if a forbidden, personal or free-text field appears. `COLLECTION_ENABLED_DEFAULT` is `false`. On this branch the check passes with no violations.

## Status

All eight Phase 8 slices, 8.1 to 8.8, are now open as draft pull requests and wait for the owner's review. Nothing in Phase 8 has been merged, deployed, tagged or published.
