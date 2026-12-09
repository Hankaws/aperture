# Agent Check Action measurement

This is the write-up behind the `/proof` page. The numbers come from a local run of the Agent Check CLI on 137 real public agent pull requests, on 29 November 2026, Europe/Oslo (UTC+1). Nothing was posted to those pull requests.

- Measured SHA: [`8f2ab36`](https://github.com/Hankaws/aperture/commit/8f2ab369f5cfa249b13aab262e5c82f0c91f8d6e) (Aperture v0.38.0). Later work on main, including #294 and #295, was not in this run.
- Test timeout: 4 minutes. The Action's default is 10 minutes.
- Full table: [dataset.csv](./dataset.csv). Machine-readable summary: [results.json](./results.json).

## Headline numbers

- 137 pull requests in the set (66 recent, 71 whose own CI failed).
- 135 ran. 126 were fully checked (25 red, 101 clear). 9 were not checked (over the 5,000-file or 50 MB read limit, or only binary / oversized files). 2 could not be cloned in time: `seejiaokai/Raptor#859` and `elainemay84/Money-Honey-Clean#12`.
- Of the 71, 29 failed a build, test or lint job, 24 a deploy job, and 18 a policy or scanner job, by job name. All 29 ran and were fully checked (11 red, 18 clear).
- Precision on the 7 reds whose own CI passed: 3 true positives, 4 false positives.
- Same-problem recall: 2 of 29 on the build/test/lint subset, and 3 of 70 of the 71 that ran (1 clone timed out). Those 3 are the same three `/check` counted.
- `/check` on the same 137, after #276: 113 clear, 18 look, 6 red; precision 5 of 6; recall 3 of 71. Types ran on 0 of 137 there. The Action ran types on 90 of the 126 it fully checked, and tests on 77.

## Method

The Action's `check()` was run locally from that SHA, with `failOn: never`, no `--comment`, and no `GITHUB_TOKEN` in the sandbox. Each PR was cloned over public HTTPS into an isolated workdir. Caches, `HOME`, and the baseline directory lived outside the clone, and `.git/info/exclude` ignored package-manager store folders, so untracked install files were not treated as the change.

A red is a same-problem catch only when the Action was red on the same problem the PR's own CI failed on, not merely because the Action was red. False positives among CI-passing reds were judged by reading the Action report.

The 4-minute test cap, the size limit, and the two clone timeouts are stated on the page. They are limits of this measurement, and of the Action, not evidence the change was fine.

## Re-checked with v0.48.4

On 8 December 2026 (UTC), the same 137 pull requests were checked again with Aperture [`0e82fcb`](https://github.com/Hankaws/aperture/commit/0e82fcb8de4ac98bf5bc5cf3b14c57cec8e6ceb2) (v0.48.4, Agent Check v1.22). Only the checks that read the code ran: parse, imports, types, safety, and the rule against removing tests. Tests did not run, so these numbers are not the ones above and do not add to them. Packages were installed with scripts off, and Yarn or Bun projects not at all, so nothing from those repositories ran. Each pull request is compared with where it left its repository's default branch, fetched 400 commits deep, and deeper (5,000 commits, then the whole history) where that was not enough.

- 129 ran. 117 were checked: 12 red, 105 clear (41 of them with something to look at). 8 were over the read limit, and 4 changed only binary or oversized files.
- 8 could not be run by this measurement: 3 because the branch they went into is not known (they are closed, and thousands of files apart from today's default branch), 2 because the repository is no longer public, 2 because they share no history with the default branch, and 1 because its run did not finish in 30 minutes.
- Each red was read: 11 are right, and 1 is a false red (OpenHands, an alias to a file its build writes; #370 makes it amber).
- Five false reds an earlier reading found were fixed before this run: mystme, vibeweb and LexCraft in #366, and the two Prisma clients never generated in #368.

Each red and its reading: [recheck.json](../../src/lib/proof/recheck.json).
