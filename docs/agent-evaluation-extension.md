# Offline agent evaluation extension: invariants-v1

The original `npm run bench:agent` remains the frozen 12-task suite; its fixture, task, held-out, manifest and baseline bytes are unchanged (corpus SHA-256 `9796c99fc22430fe536d858953e029ddc0a113ae5ddbe6ec1b429b6d452cab93`). Do not combine the two baselines or compare their aggregate scores as if the tasks were the same.

Run the separate, opt-in extension:

```sh
npm run bench:agent:extension
```

It takes no arguments and offers no paid-provider or automatic update option. It uses the existing agent plan/build loop, scripted model transport and isolated bundled test runner. The Node 22 runner has the existing permission and empty-environment restrictions; it cannot deny the network and is not a hostile-code sandbox. These fixtures and scripted edits are original, synthetic, dependency-free code and make no network requests. This measures deterministic loop/control and grading behavior, **not real model capability or production safety**.

## Three independent invariant tasks

| Task | Invariants |
| --- | --- |
| `tenant-document-isolation` | Tenant-scoped duplicate IDs; read/write role checks; denied/missing operations leave state intact. |
| `idempotent-stock-reservation` | Exact replay, conflicting request rejection, failed/invalid request non-consumption, immutable receipt snapshots. |
| `atomic-job-transition-batch` | Ordered transitions, full rollback on late errors, valid chains for the same job, in-place successful commit. |

Each uses clean public tests and distinct held-out cases. Only the explicitly requested existing source file is editable; package/config/test bytes, file set and held-out paths are protected. The extension rejects direct runner/test execution plumbing and writes through intrinsic global names, locks the isolated grading realm’s native assertion/runner intrinsics and prototypes before the candidate runs (including alias/computed writes), checks parse/import/type/safety, and requires the exact immutable public and public-plus-held-out test labels/counts to pass. It does not mask failures by name or count a skipped test as a pass. The held-out files are injected only after editing; the report emits IDs, digests and result counts, not test/answer text. Correct controls pass; plausible wrong, partial and unchanged answers fail held-out checks. Tampering controls include direct, alias and computed attempts to replace equality and other runner intrinsics on every unchanged buggy fixture. The lock is extension-grading-only defense in depth, not a security boundary against hostile arbitrary code. The tenant scripted model repairs an intentionally wrong role guard only after visible project-test feedback.

The manifest (SHA-256 `9f622ee86b470110a163e076c3bb6372d94dda21fb2a67f109594bc3b7539a89`) and initial measured baseline are separate files under `src/lib/bench/agent/extension/`. The manifest binds fixture bytes, ordered tasks, asks, editable paths, public/held-out counts, held-out tests, correct/wrong/partial controls and the retry script. To inspect hashes without revealing inputs:

```sh
node --experimental-strip-types scripts/agent-extension-corpus-report.ts
```

The initial scripted run observed 3/3 completed tasks, 10 model calls and 1 retry, with estimated 28,488 input and 1,047 output tokens (29,535 total). The extension gate requires every task to finish within its separately recorded per-task call/retry limits and the existing 10% aggregate input-token slack; it never rewrites the baseline. These estimates are not real provider usage or costs. The original suite continues to run separately.
