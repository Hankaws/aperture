# Withdrawn release and next-candidate preflight

## Record: v0.59.0 — intentionally never published

| Field | Reviewed record |
| --- | --- |
| Version | `0.59.0` (historical changelog heading retained) |
| Original prepared release merge | `1fb154ba449248b0147c0b58791b049f66d49328` |
| Reason | The prepared source archive contains the removed noncommercial OpenBot regression fixture. |
| Publication status at review | No v0.59.0 tag or published release. The latest actual published application release was v0.58.0. |
| Proposed successor | v0.60.0, **not** prepared, tagged, approved, or released. |

The historical target was selected by the existing first-parent version-change rule.
The subsequently cleaned source is a different snapshot; changing the target of
0.59.0 would disguise that fact. The [provenance inventory](code-provenance.md)
and independent replacement work preserve historical credits, but do not remove
older Git history or public archives. See [bundle licenses](bundle-licenses.md)
for the retained notices and unresolved dependency-provenance questions.

The exact version and historical SHA live in
[`src/lib/release-withdrawal.ts`](../src/lib/release-withdrawal.ts). The publish
and URL/notes helpers refuse the withdrawn version; batch publication excludes it
from waiting and skipped versions. The URL helper checks Git refs (not private draft releases); the publisher checks complete release listings
and raw withdrawn tag refs before planning and again before mutation, stops on
uncertain metadata, and refuses an existing candidate tag on the wrong commit. Downstream build dispatches use the exact verified commit rather than a moving tag.
The verifier reports the withdrawal separately from ordinary gaps and fails on
any visible unexpected withdrawn tag or release, including drafts, and checks the latest three eligible app tags at their exact commits. A read-only
GitHub token may not see private drafts; the publisher's existing push-authorized
token is needed to see those. The main-branch scheduled Release check detects
unexpected historical tags when it next runs; an event using an old tag's
historical workflow definition may still execute pre-guard code.

This is a tool-level safeguard, not a GitHub ruleset or server-side prohibition.
An older checkout, manually created tag/release, direct npm publish or separate
Action repository's manual build can bypass it. A concurrent manual GitHub tag mutation after the last pre-write check also cannot be made atomic by this client; the pinned downstream build SHA avoids moving-tag checkout. Do not use those paths for
v0.59.0 or its original SHA. Do not rewrite or delete historical Git data here.
If an unexpected ref, release or draft appears, stop release work and investigate;
do not automatically move or delete it.

## v0.60.0 preflight — HOLD, separate owner approval required

1. Choose and review the exact **post-cleanup** candidate merge, with an app
   version bump and its own release preparation PR only when authorized. Record
   the SHA and both protected/replay build identities. Preserve the v0.59.0
   historical section; the new release notes must cover its previously
   prepared changes **plus** all subsequent Unreleased lines since the actual
   published baseline v0.58.0. The ordinary notes generator stops at the previous
   version heading, so explicitly combine the two groups without presenting the
   withdrawal as a shipped release. Confirm the candidate's exact target before
   any tag is created.
2. Inspect new source archive, actual Agent Check npm tarball and both Action
   outputs separately for removed fixture markers, retained notices and exact
   built dependency inventory; verify the artifact/license policy on the
   final SHA. Resolve outstanding earlier source/history and Grok/template
   redistribution rights, nested WASI/compiler/runtime notices, ambiguous
   embedded upstream revisions and external-source terms before commercial
   distribution. A green build and known-notice fix are not legal clearance.
3. Compare Agent Check's npm bytes with the published package and intentionally
   bump its version if different (currently package 1.2.1 is already tagged).
   No reuse or retargeting of existing npm tags, no publishing while review is
   incomplete. Verify Action source freshness and generated artifacts separately.
4. Rehearse exact candidate upgrade and rollback from/to **v0.58.0**, the last
   actual published app release, on disposable isolated stores; do not use
   withdrawn v0.59.0 as a rollback artifact. Reconfirm latest published ref and
   current production identity. Rerun protected PG18 acceptance, journaled
   deletion/restore, browser/standalone evidence and full current-main CI.
   Preserve live data, database and credentials; the existing deployment
   runbook ([live-site.md](live-site.md)) applies.
5. Verify actual GitHub hosted PR installation/permission/check behavior on a
   small authorized isolated repository, including good/bad status, branch
   protection changes and cleanup. Standalone Action/stand-in success alone is
   not a hosted integration proof. Verify the paid-plan owner checklist,
   checkout gating and sandbox/billing safety; no live payment or production
   configuration changes as part of this preflight.
6. Only after the remaining gates are resolved and the owner separately approves
   publication, rehearse the current-main command with
   `npm run release:publish -- --dry-run`. Check exact source release, downstream
   tags and npm targets. Production deployment is separate from publishing
   GitHub artifacts; do not infer production identity from a version label
   or trigger deployment, purchases or migrations here.

This safeguard does not bump any version, publish any artifact, create a tag,
change credentials or permissions, or deploy to production.
