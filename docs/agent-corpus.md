# The offline agent evaluation corpus

The Phase 9.4 roadmap calls for frozen, reviewable offline evaluation before adding
real-model runs. This is an input identity, not a new score or a model benchmark.
It freezes the current twelve tasks and four synthetic fixtures in
[`corpus.json`](../src/lib/bench/agent/corpus.json), separately from the outcome
[`baseline.json`](../src/lib/bench/agent/baseline.json).

The manifest uses versioned, domain-separated SHA-256 hashes of canonical JSON.
Fixture and held-out file maps are sorted by path; their exact text is retained in
the hash. A task binds its fixture digest, ID, instruction, held-out files,
required removals, known correct edits/removals and known wrong edits. Task,
edit and removal order matter. No source text or held-out test content is printed:
only fixture/task IDs and digests. Hashes establish input identity, not ownership,
correctness, or signed authenticity.

## Reproduce and review

```sh
node --experimental-strip-types scripts/agent-corpus-report.ts
node --experimental-strip-types --test src/lib/bench/agent/corpus.test.ts
npm run bench:agent
```

The report reads the checked-in evaluation inputs and writes nothing except
its JSON output. The unit test compares them to the frozen manifest and fails on
drift. It runs as part of the existing test suite. Review intentional task,
fixture, held-out or known-answer changes directly, verify the correct/wrong/no-op
controls and scripted benchmark, and only then update the manifest in that
reviewed change. Never regenerate it merely to silence a failure.

The grading engine and outcome baseline are separate and are not frozen by this
manifest. Scripted runs measure the agent loop, not real-model quality. This guard
makes neither paid model calls nor network requests and does not change the
runtime product, deployment or permissions. See the
[Phase 9 roadmap](phase-9-roadmap.md) for the separate isolation and budget
requirements for real-model evaluations.
