# Source-bound test evidence

CI preserves the existing Node test command's exact test globs, TAP output and exit status. The two test jobs use a second reporter, retaining a bounded JSON artifact per OS, run and attempt for seven days. Agent Check still runs and reports structural test removals normally.

The artifact is **candidate-controlled**, not an independent attestation, a replacement for CI or authorization to merge. `complete` means the reporter found internally consistent terminal events, source locations, tracked file bytes, per-file and aggregate counts and expected full-suite file inventory. It does not mean the tests passed or that the candidate cannot forge evidence. Failed, cancelled, skipped and TODO cases remain distinct. Unsupported-platform skips remain skips, not successful tests.

The report includes checkout commit, tree and parents, platform and Node version, claimed CI repository/run/attempt/job, exact test source paths and blob IDs, locations, structured name ancestry and original status. It omits raw stderr, stdout and error messages. The trusted collector must independently obtain exact job and artifact IDs/digests and verify the checkout, source declaration and platform condition using protected sources. Any uncertain, missing, inconsistent, changed or unverified evidence is incomplete and cannot establish transfer eligibility. Private code, private test reports, signing credentials and billing secrets never belong in the public artifact or workflow.

Local developers can use ordinary `npm test` as before. To rehearse the evidence entrypoint, set `RUNNER_TEMP` to a new empty directory and run `node scripts/test-with-source-evidence.mjs`. The runner refuses an existing output path. Its result remains a candidate-controlled rehearsal.
