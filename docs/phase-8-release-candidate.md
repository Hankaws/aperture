# Phase 8.5 — Release candidate comparison, dependency and reproducibility review, draft release notes

This slice adds an offline review of a release candidate. It compares the last release tag with a
candidate ref, checks that `package.json` and `package-lock.json` agree and that every locked
registry package carries an integrity hash, looks at what a repeatable install and a publishable
package need, and drafts release notes from the **Unreleased** part of `CHANGELOG.md`.

It reads only this repository and its git history. It writes no file, changes no version, makes no
tag, pushes nothing, and contacts no remote or registry. **Nothing here merges, deploys, publishes,
tags or chooses a version.** The next version and any release wait for the owner.

## Running it

```sh
node --experimental-strip-types scripts/release-candidate-check.ts
node --experimental-strip-types scripts/release-candidate-check.ts --base v0.56.1 --head HEAD
node --experimental-strip-types scripts/release-candidate-check.ts --json
node --experimental-strip-types scripts/release-candidate-check.ts --draft-notes
```

- `--base` is the release to compare with. By default it is the newest tag named `vX.Y.Z` that `HEAD`
  can reach (`v0.56.1` today).
- `--head` is the candidate (default `HEAD`). Files are read from that commit, so a branch can be
  reviewed without checking it out. When `--head` is `HEAD` and `package.json`, `package-lock.json`
  or `CHANGELOG.md` has uncommitted changes, those three are read from the working tree.
- `--json` prints the whole report as JSON. With `--draft-notes` as well, the JSON also holds the
  draft notes.
- `--draft-notes` prints only the draft release notes.
- Exit 0 when there is no blocking finding, 1 when there is at least one, and 2 when the arguments
  or a ref could not be read.

`src/lib/ops/release-candidate.ts` holds the review itself and is pure; the script only reads git
and passes the result in. `src/lib/ops/release-candidate.test.ts` runs with `npm test`.

## What it checks

| Review | What | Blocking when |
| --- | --- | --- |
| Comparison | Commits and files between the base and the candidate, sorted into high-risk areas: migrations, auth and security, billing, workflows, public packages, dependencies | Never; these are listed for a person to look at |
| Lockfile agreement | Name and version of the root, and every declared dependency spec, the same in `package.json` and the lockfile root, both ways | They differ, or a dependency is in one and not the other |
| Dependency specs | Each declared spec, and each spec of a local folder in the lockfile | A git, URL or wildcard (`*`, `latest`, `x`) spec, or a `file:` path outside the repository |
| Integrity | Every locked registry package has a `sha512`, `sha384` or `sha256` integrity hash | One is missing. Packages bundled inside another tarball (`inBundle`) are covered by the parent's hash and are only noted |
| Sub-packages | A local folder the lockfile records (`packages/agent-check/ts6`) has the same name, version and specs | They differ |
| Overrides | Every locked copy of an exactly overridden package has that version | Never; a copy at another version is a warning |
| Install scripts and licenses | Packages with `hasInstallScript`, and license names in the lockfile | Never; install scripts are noted, a registry package without a license is a warning |
| Reproducibility | `engines.node`, `packageManager`, the Node versions the workflows use, the root `LICENSE` | The root `LICENSE` is missing. No `engines.node` is a warning |
| Publishable packages | Each `packages/*` that is not private has name, version, license, `files` or `exports`, and a `LICENSE` file | One of them is missing |
| Release notes | `CHANGELOG.md` has `## Unreleased`, and the draft notes hold every item under it, word for word | The heading is missing, or an item is left out |

## Observed findings: `v0.56.1` → Phase 8.4 (`f3cec21b`)

Run on 25 December 2026 on this computer, before this slice's own files were added. **Result: passed,
no blocking findings, 1 warning.**

- **Comparison:** 74 commits, 167 files (64 added, 103 changed, 0 deleted, 0 renamed). `v0.56.1` is an
  ancestor of the candidate.
  - Migrations: none changed.
  - Auth and security: 10 files, among them `src/lib/auth/client.ts`, `src/lib/auth/sign-in-problem.ts`,
    `src/lib/security/at-rest.ts`, `src/lib/security/read-capped.ts`, `src/lib/acp/session.server.ts`
    and `vite.config.ts` (the new response headers from 8.1).
  - Billing: 9 files under `src/lib/billing/` (account reader, cost, model caption, plans). These are
    the model-cost and account views already on `main`; the Phase 7 Polar stack is not in this
    candidate.
  - Workflows: `.github/workflows/ci.yml` (the outage smoke step, and the upgrade checks now start
    from 0.56.1).
  - Public packages: none changed.
  - Dependencies: `package.json` and `package-lock.json`. The only added dependency is
    `age-encryption` 0.3.1 (exact), with its `@noble/*` and `@scure/base` packages, for the encrypted
    nightly copies.
- **Lockfile agreement:** `package.json` and the lockfile root both say `aperture@0.56.1`, and all 98
  declared specs agree.
- **Dependency specs:** 97 registry specs and 1 `file:` spec, `aperture-typescript6` →
  `file:packages/agent-check/ts6`, a private folder of this repository that the lockfile links. No
  git, URL or wildcard specs.
- **Integrity:** 557 of 557 locked registry packages have an integrity hash. Six more entries under
  `@tailwindcss/oxide-wasm32-wasi` are bundled inside that package's tarball and have no hash of
  their own.
- **Overrides:** `nf3` 0.3.17 and `@tanstack/start-server-core` 1.169.39 are each applied to the one
  locked copy.
- **Install scripts:** only `fsevents` (optional, macOS).
- **Licenses:** MIT 450, Apache-2.0 32, ISC 29, MPL-2.0 25, BSD-3-Clause 8, BSD-2-Clause 6,
  BlueOak-1.0.0 3, OFL-1.1 2, 0BSD 2, and one each of Python-2.0, CC-BY-4.0, Unlicense,
  (MIT OR GPL-3.0-or-later), (MIT AND Zlib) and MIT AND ISC. Every registry package names a license.
  `packages/agent-check/ts6` names none; it is private, and the repository `LICENSE` covers it.
- **Reproducibility:** **warning:** the root `package.json` has no `engines.node`, while every
  workflow uses Node 22, so an install on another Node version is not refused. There is no
  `packageManager` field, so the npm version is not recorded (noted only). Adding either changes
  what installs accept, so it is left for the owner to decide.
- **Publishable packages:** `packages/agent-check` (`aperture-agent-check@1.1.0`) has name, version,
  license, `files` and a `LICENSE` file. `packages/agent-check/ts6` is private.
  `packages/aperture-bot` has no `package.json`, so it is not an npm package here.
- **Release notes:** 25 items under `## Unreleased` (9 Added, 8 Changed, 8 Fixed), all in the draft.

With this slice's own files the comparison grows by those files and one changelog line; the
dependency findings stay the same.

## Dependency advisories

The checks above read the lockfile only. Separately, `npm audit --offline` was run on this computer
on 25 December 2026 and answered **0 vulnerabilities** (355 production, 144 development and 68
optional dependencies). An offline audit can only use advisory data already on this computer, and it
printed no sign of fetching any, so this is **not** a live registry advisory review. A live
`npm audit` against the registry, or GitHub's dependency alerts, is still needed before release and
is left for the owner.

**Done on 29 December 2026** for `main` at 08477eb5: a live `npm audit` found **0 vulnerabilities**
in 469 packages. The same command found 3 in a control project with old versions of `undici` and
`better-auth`, so it does look them up. Repeat it for the commit that is released. The registry's
signatures were not checked (`npm audit signatures`): the computer could not reach the service that
holds the keys. Every package is still held to the hash in the lockfile.

## Draft release notes

Generated with `--draft-notes` for `v0.56.1` → `f3cec21b`. **DRAFT: not published, awaiting the
owner's version choice and approval.**

```markdown
DRAFT — not published. The version is still TBD by the owner.

# Draft release notes: version TBD

Changes since v0.56.1 (86fed703) up to HEAD (f3cec21b): 74 commits, 167 files (64 added, 103 changed, 0 deleted).

Areas to look at before release:

- auth and security: 10 files
- billing: 9 files
- workflows: 1 file
- dependencies: 2 files

## Added

- **A local load and soak check records how the database limits hold under bursts.** On a disposable database in memory, it sends concurrent rate-limit counts, project and chat saves and reads, background job starts racing for one account's slots, and health reports, then repeats mixed work over several soak rounds. It reports p50, p95 and p99 latency, errors, throughput and memory growth against proposed budgets, and checks that no account passes its rate limit or its job slots. It stays on this computer and contacts nothing. `docs/phase-8-load-soak.md` has the record.
- **A health answer can be judged, and there are runbooks for incidents and support.** A probe reads what `/api/health` answers, from a file, from stdin or from one request, and says whether it is fine, a warning or something to look at now: the site down or not healthy, a slow database, a nightly copy older than the proposed recovery point or than three days, or the site closed for a repair or a restore. It exits with an error when something needs looking at now, and it passes on nothing secret. `docs/phase-8-incident-support-runbooks.md` says what to do, and what to ask people who write in. The thresholds are proposals, and no outside monitoring is set up.
- **A recovery drill measures how a lost site comes back.** On disposable databases in memory, it makes a nightly copy, puts it back, replays deletions from a separate journal, and checks that the data, the schema and the deletion fences are as they were, and that sign-ins and saved keys stayed out. It records how long each step took, against a proposed recovery point of 30 hours and recovery time of 4 hours, which wait for the owner's approval. `docs/phase-8-recovery-rpo-rto.md` has the record.
- **A signed-out visitor's address is no longer stored for public pull request limits.** A check of a public pull request, or a pull request card in a chat, kept `ip:` and the address in the shared rate-limit table for up to half an hour. It now keeps only a keyed hash of the address, which still counts each address apart. The privacy page says so. The deployed site also tells browsers not to send the page address to other sites, and turns off the camera, the microphone and the location, which Aperture does not use. ([#700](https://github.com/Hankaws/aperture/pull/700))
- **An applied change can be sent to GitHub from Composer.** In a project from GitHub, Composer says how many of its files the repository does not have yet. The button beside it opens the dialog that the status bar opens: push them, or open a pull request. ([#687](https://github.com/Hankaws/aperture/pull/687))
- **A server can open more connections to its database.** With a database in another region, people waited in line for the ten connections of one server. `APERTURE_DB_CONNECTIONS` raises the number; `docs/staging.md` says when that helps. ([#694](https://github.com/Hankaws/aperture/pull/694))
- **"Report a problem", where something broke.** It is on the error screen, on a panel that stopped, in the footer and under "How this works" in the editor, and opens a public GitHub issue. The version, the page, your browser and what the screen said are filled in, with keys hidden. You can change them before you submit it. ([#689](https://github.com/Hankaws/aperture/pull/689))
- **The whole site can be closed for a repair.** One switch in the code does it, or `APERTURE_CLOSED=1` where the host has settings. Every page then says so, and nobody can sign in, read or save. What people had open stays in their browser and is saved once the site is back. ([#689](https://github.com/Hankaws/aperture/pull/689))
- **A lost site can come back from last night's copy.** A site can give a copy of its database to a private GitHub repository every night. It leaves the server locked, and only the owner's key opens it. Saved model keys and sign-ins are not in it. `docs/backup.md` says how to set it up, try a copy and put one back, and until then nothing is copied. ([#693](https://github.com/Hankaws/aperture/pull/693))

## Changed

- **Disconnecting GitHub ends its token on GitHub too.** That goes for a token from **Connect with GitHub**, also when you connect again or delete your account. A token you made yourself and pasted is yours to delete: Aperture now says that it still works, with a link to the page on GitHub. ([#684](https://github.com/Hankaws/aperture/pull/684))
- **The first model key you save is used at once.** A key for GPT, Claude, Gemini or DeepSeek waited until you had picked that model as well, and Composer kept to recordings or asked for a Grok key. If the model you have can answer, it stays. Settings link to the page where each provider makes keys, and the list of models ends in "Add a model key…". ([#687](https://github.com/Hankaws/aperture/pull/687))
- **A request with nothing open starts a project.** It used to run on the files of the sample project, which nobody could see. If it writes a page, the preview opens with it. ([#687](https://github.com/Hankaws/aperture/pull/687))
- **Review and a plan's workers use the model you picked.** Both asked for Grok, so with any other key they could not start, and said "Need 2 turns for these workers". Until you choose a crew, your model does it. "Show crew" opens the list to choose from, and a run that cannot start says what is missing. ([#687](https://github.com/Hankaws/aperture/pull/687))
- **The editor's checks have the last word on a change.** Each reply on aperturesais.grok.me ended in "Not checked", also when the checks had run in your browser and passed. That line is gone where the server runs no tests, and what your checks found stays with the change you applied. ([#687](https://github.com/Hankaws/aperture/pull/687))
- **The recorded demo answers only what was recorded.** Another request got the last recording again, a bug you had fixed was still listed, and in a project of your own it spoke of the sample's bugs. Now it says what it knows and how to get a real model: sign in and save a key. ([#687](https://github.com/Hankaws/aperture/pull/687))
- **`/api/health` notices more.** It says since when the database is in use, so an empty new one cannot pass for the old one, and whether the server's key still opens what was saved last. The check of the live site reads both, opens the front page and one of its scripts, and prints how long the database takes. ([#689](https://github.com/Hankaws/aperture/pull/689))
- **The terms say to keep a copy of what matters to you.** Work saved on the hosted site can be lost. ([#689](https://github.com/Hankaws/aperture/pull/689))

## Fixed

- **A moment without the server no longer takes the model menu away.** The editor asked for your account once and gave up if no answer came. The model menu, background jobs, outside agents, History and Import patch were then missing until you reloaded the page, and Settings could not show your plan or keys. Now the page keeps the account it last read and asks again by itself. Opening a project also asks at most twice; it was up to eight times. ([#678](https://github.com/Hankaws/aperture/pull/678))
- **A change isn't called safe while you still have to choose.** When you had typed in the same lines as a waiting change, the check bar already said "Safe to apply" in green, but the checks had only run with the change's lines, not with yours. It now says "Choose which lines to keep", and that yours were not checked yet. ([#678](https://github.com/Hankaws/aperture/pull/678))
- **A message sent right after opening the editor is not lost.** Until your account had been read, Enter did nothing, without a word. Now the message waits for it and goes out. If the account cannot be read, Composer says so and tries again with your next send. ([#687](https://github.com/Hankaws/aperture/pull/687))
- **Composer keeps to the end of the thread** when the verdict or the line of an applied change comes in, and on a phone when you go back to it. ([#687](https://github.com/Hankaws/aperture/pull/687))
- **Small things of a first visit.** "GitHub off" went away only when you left the window and came back. "Your Grok key" was shown to people without a key. The line under the box named files with nothing open. On a phone the number of a pull request was drawn over the plan's count. ([#687](https://github.com/Hankaws/aperture/pull/687))
- **Many scheduled tasks due at one time start sooner.** Each call of the timer took ten schedules, so of 200 tasks set for nine o'clock the last began about twenty minutes late. Now a call starts up to fifty. ([#694](https://github.com/Hankaws/aperture/pull/694))
- **A published site without its database says so.** When the host left it out, Aperture went on with an empty one in the server's memory. The editor said "Saved", and all of it was gone with the server. Now nothing is saved there, your work stays in the browser, and `/api/health` says what to do. ([#689](https://github.com/Hankaws/aperture/pull/689))
- **A sign-in that cannot start says why.** "Continue with Google" and "Continue with X" did nothing at all when Aperture was busy or did not answer. ([#689](https://github.com/Hankaws/aperture/pull/689))

DRAFT — not published. Nothing here chooses a version, makes a tag, or publishes a release.
```
