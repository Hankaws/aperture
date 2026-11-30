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
