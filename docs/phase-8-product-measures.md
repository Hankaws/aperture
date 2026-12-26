# Phase 8.8 — Privacy-appropriate product measures (design only)

> **DESIGN ONLY — NO COLLECTION IS ENABLED OR WIRED. COLLECTION WAITS FOR OWNER APPROVAL.**
>
> Nothing in this slice collects, stores, sends or counts anything new. It proposes measures,
> sets the privacy rules they would have to meet, and adds an offline check that those rules hold.
> `COLLECTION_ENABLED_DEFAULT` in `src/lib/ops/product-measures.ts` is `false`, and no part of the
> app, the bot, the CLI or the Action imports that module.

## Why measures at all

Aperture can already tell, from its own tests and the offline benchmark, whether Agent Check
catches a skipped test or a broken one. What it cannot tell is how the product behaves for people
over time: whether checks finish, how long they take, and whether the server stays healthy. The
five families below are the smallest set that would answer that without learning anything about
a person or their code.

The site already counts six things a day, described under "What is counted" on the
[privacy page](../src/routes/privacy.tsx): each is a count and nothing else, nothing is sent when
the browser asks not to be tracked (Do Not Track or Global Privacy Control), and each day's counts
are deleted after a year. Any measure here would have to be at least as strict, and stricter on
retention.

## The five measure families

| Family | Proposed measures | Dimensions (closed lists) | Never included |
| --- | --- | --- | --- |
| 1. Check detection | `check_runs`: Agent Check runs by surface and outcome (pass, fail, error). `check_findings`: findings by rule category (skipped tests, broken tests, fake passes, typecheck, lint, other). | surface: editor, bot, cli, action, mcp | The code, the diff, file names, repository names, the finding's text or line. |
| 2. False positives | `benchmark_false_positives`: staged cases in the offline benchmark corpus that Agent Check judged wrongly, by category. `finding_disputes`: findings a person explicitly marked as wrong, by category. | category | Any free-text reason, the code, or who disputed it. |
| 3. Completion | `task_outcomes`: tasks or sessions completed, cancelled or errored, by surface. | surface: editor, bot, cli, action; outcome: completed, cancelled, errored | Prompts, answers, files, project names. |
| 4. Latency | `check_latency` and `operation_latency`: runs and key operations (send, check, save, preview) by coarse duration bucket. | bucket: under 250 ms, 250 ms to 1 s, 1 s to 5 s, 5 s to 30 s, over 30 s | Exact durations tied to a person, request contents. |
| 5. Reliability | `reliability_events`: HTTP 5xx answers, degraded health answers and failed background jobs. `reliability_recoveries`: failures followed by a healthy state, so a recovery rate can be read. | kind: http_5xx, degraded_health, job_failure | Addresses, accounts, request bodies, error messages. |

False positives come from the offline benchmark first. The `/benchmark` page already runs Agent
Check on a staged corpus, so a false-positive rate can be measured locally without any live
feedback. `finding_disputes` is only a proposal: no dispute control exists today, and adding one
would be its own change, reviewed separately.

Each measure is a daily count per combination of its dimensions. A cell looks like this:

```json
{ "measure": "check_findings", "day": "2026-12-25", "dimensions": { "surface": "cli", "category": "skipped_tests" }, "count": 42 }
```

## Privacy boundaries

**Never collected**, whatever the owner later decides:

- source code and diffs;
- prompts and AI responses;
- file paths and file names;
- repository names and URLs;
- commit messages;
- email addresses, usernames, and user or account IDs;
- raw IP addresses and device fingerprints;
- third-party analytics scripts or cookies.

**Aggregation and retention**, as proposed:

- **Coarse time:** one bucket per UTC day (`YYYY-MM-DD`), never a timestamp.
- **Closed lists only:** every dimension value comes from a short fixed list. No free text, and no
  field outside `measure`, `day`, `dimensions`, `count` and `suppressed`.
- **Minimum threshold:** a cell with fewer than k = 10 events is suppressed, and a suppressed cell
  does not carry its count. Zero is kept, since it identifies nobody.
- **Short retention:** daily aggregates are deleted after 90 days, shorter than the year the
  existing counts are kept.
- **No tracking opt-out bypass:** Do Not Track and Global Privacy Control keep being honoured.
- **Disclosure first:** the privacy page (`src/routes/privacy.tsx`) must be updated and published
  to say what is counted, how long it is kept and how to decline, **before** any collection is
  turned on. This slice does not change that page.

## Owner approval checklist

Before any collection code is written or turned on, the owner decides, in writing:

1. Which of the proposed measures, if any, to keep.
2. Whether each kept measure is opt-in, local-only (shown to the person, never sent), or a
   server-side aggregate.
3. How long daily aggregates are kept (90 days is proposed).
4. The smallest cell that may be shown or kept (k = 10 is proposed).
5. The wording added to the privacy page, which must be published before any collection starts.
6. That Do Not Track and Global Privacy Control keep being honoured, as the existing counts do.

Until then, collection stays off.

## The offline check

`src/lib/ops/product-measures.ts` holds the proposed catalog (`PROPOSED_MEASURES`), the
never-collect list, the checklist, and pure functions that check the design:

- `validateMeasureCatalog` checks the shape, that all five families are present, that ids are
  unique, and that every dimension has a short closed list of values.
- `validateMeasureEvent` checks one proposed cell and fails closed: forbidden field names
  (code, prompt, diff, path, file, repo, commit, email, user, ip, cookie, token, fingerprint and
  others) are refused wherever they appear, values that look like an email, an IP address, a URL,
  a repository or a file path are refused, unknown fields and dimensions are refused, the day must
  be a UTC day, and a cell under k = 10 must be suppressed.
- `evaluateMeasuresDesign` checks the whole design and fails if collection is on without the
  owner's approval recorded as exactly `true`.

```sh
node --experimental-strip-types scripts/product-measures-check.ts
node --experimental-strip-types scripts/product-measures-check.ts --json
```

It exits 0 when the design passes every rule, 1 on any violation, and 2 when an argument or a
record cannot be read. `--record design.json` checks a proposed record instead
(`catalog`, `collectionEnabled`, `ownerApproved`, `events`). It runs offline, reads only that
file when given, writes nothing, and contacts nothing.

On this branch the check passes: collection is off, 9 measures across the 5 families, no
violations. `src/lib/ops/product-measures.test.ts` covers the rules above and confirms that
nothing in the app imports the design.

## Not done here

- No collection, telemetry, analytics or external reporting was added, enabled or wired.
- The privacy page was not changed.
- Nothing was merged, deployed, tagged, version-bumped or published.
- Legacy Paddle stays inactive, and live commercial sales stay off.
