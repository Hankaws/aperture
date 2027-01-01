# Aperture Agent Check

**Your AI agent writes it. Aperture catches it before you merge.**

Aperture Agent Check is an open-source GitHub Action that runs deterministic pull request checks with no AI model. It checks parsing, imports, new TypeScript errors, tests, leaked secrets and suspicious dependencies, and tells you both what went wrong and what it could not check. No Aperture account or API key is needed.

[Website](https://aperturesais.grok.me) · [Benchmark](https://aperturesais.grok.me/benchmark) · [Source code](https://github.com/Hankaws/aperture)

## Use it

Save this workflow as `.github/workflows/aperture-agent-check.yml` in an npm project:

```yaml
# .github/workflows/aperture-agent-check.yml
name: Aperture Agent Check
on: pull_request

permissions:
  contents: read

jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0 # the check compares against the pull request's base
          persist-credentials: false # do not leave the checkout token in Git
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci # the tests need it: declared packages left uninstalled make Tests amber
      - uses: hankaws/aperture-agent-check@v1
        with:
          comment: false
```

`@v1` follows the latest v1 release. To use a fixed version, replace it with the exact release tag, such as `hankaws/aperture-agent-check@v1.36`. For projects that use pnpm, Yarn, Bun, Python, Rust or Go, replace the dependency installation step with your project's own. See [which tests run](#which-tests-run).

Make it a required check in the branch's protection rules, and a red check blocks the merge.

**Use it on `pull_request` with read-only permissions and no secrets.**
Dependency installation and tests execute pull request code. Agent Check filters
its child process environment but is not a security sandbox: code in the same
runner job must not be given a writable repository token, PAT or other secrets.
The checkout step above opts out of persisting its read token in Git. Keep
untrusted code away from privileged `pull_request_target` and `workflow_run`
jobs. See GitHub's [secure use guidance](https://docs.github.com/en/actions/reference/security/secure-use)
and [workflow permissions](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#permissions).

### Permissions

| Use                                         | Permissions                                |
| ------------------------------------------- | ------------------------------------------ |
| Default checks, annotations and run summary | `contents: read`                           |
| Maintainer mode without comments            | `contents: read` and `pull-requests: read` |

Default checks use the workflow's read-only `GITHUB_TOKEN` and need no extra secrets.
Results appear as check status, annotations and the run summary. No comment is
needed to block a merge. If you installed an earlier generated workflow that
grants write permissions or enables comments, update it to the example above;
upgrading the action alone does not change your repository's workflow.

### Optional comments in trusted workflows only

The legacy `comment: true` input remains for workflows where the operator
trusts **all** executed code, including dependency installation, tests and
actions. It requires a token authorized to post PR comments; it is not a safe
reason to grant write access to an untrusted PR job. Do not enable it in the
workflow above. If you need comments for untrusted PRs, design and independently
review a separate trusted reporting job that neither checks out nor executes PR
code or untrusted artifacts; do not run this action under an elevated trigger
to post comments.

The action only attempts this optional comment for a verified same-repository
`pull_request` event. A fork is skipped even if repository settings allow write
tokens, and a missing or read-only token or rejected request leaves the checks
and their exit status unchanged. Same-repository PRs are not inherently trusted;
the event check is not a sandbox or permission boundary, and earlier steps in the same job could modify event data.

Example result (shown without the badge and additional change details): when a change to `src/price.ts` adds a required `currency` argument but leaves an existing caller unchanged, Aperture reports:

> **src/cart.ts: TS2554 at line 11: Expected 2 arguments, but got 1.**
>
> 2 checks red on 1 changed file. Do not merge this as it is.
>
> |     | Check           | Result                                                                                         |
> | --- | --------------- | ---------------------------------------------------------------------------------------------- |
> | ✓   | Parses          | 1 file parses.                                                                                 |
> | ✓   | Imports resolve | Every import in 1 script resolves.                                                             |
> | ✗   | Types           | src/cart.ts: TS2554 at line 11: Expected 2 arguments, but got 1.                               |
> | ✗   | Tests pass      | npm run test fails on this runner: not ok 2 - the label says how many items and what they cost |
> | ✓   | Safety          | No keys, no checks switched off, no new packages, no CI changes.                               |

A red check puts an annotation on the line in the pull request's **Files changed** tab and fails the step; the run's summary lists everything.

## What it checks

- **Parses**: every changed file parses.
- **Imports resolve**: `import`, `export … from` and `require()` point at files that exist and packages in `package.json`, including in files that imported something the change deleted.
- **Types**: the real TypeScript compiler with your installed packages' types, before and after, so only errors this change brings in are red, in the changed files and in the files that use them.
- **Tests**: a change that skips, deletes, narrows or cuts short the tests is red even when what is left passes. The project's own test script also runs on this runner. If it fails, the base runs too, and a failure that was already there is reported as one, not blamed on the change. When the tests run on the project's packages, `package.json` declares some, and the install is missing or did not finish (some of them are not in `node_modules`), Tests is amber and names what is missing, rather than a skip that would read as clear. It is red only when this change edits what gets installed (a lockfile, `.npmrc`, or the packages in a `package.json`, in the project's folder, above it or below it): then the base installs and this change's install is the one that fails. A failed install the base shares (a stale lockfile, a native package that will not build on this runner's Node) is not blamed on the change, as with a timeout the base shares; Types then checks without the half-installed packages' types, as it does with none, so it does not blame the change for them.
- **Safety**: red for a key or token written into the code (GitHub, AWS, xAI, OpenAI, Anthropic, Google, Slack, Stripe, a private key) or values written into a `.env` file, and for a check switched off: `// @ts-nocheck`, `strict` loosened in tsconfig, a lint or typecheck script emptied. A new dependency that does not exist on the npm registry is red (likely a made-up name). One published in the last 7 days, or with very few downloads, is amber. Established packages are checked and not held. Amber, to look at and not held, also for a package installed from a URL, an install script, an edited CI workflow, a lockfile that moved with no dependency change, and a new `@ts-ignore` or `eslint-disable`. Turn the registry lookup off with `check-registry: false`. Safety reads every changed text file, code or not, so a key in a workflow, a YAML config, a `.pem` or a Python script is red too. A key is never repeated, only its kind and line.
- **Project checks**: your project's own rules, in `.aperture/checks.json`: a pattern for one line, the files it applies to, the line it was made to catch, and what to write instead. Each line a pull request adds is read against them, code or not, so a mistake you have seen once is red every time after. The checks come from the base branch, so a pull request cannot remove one to get past it, and Safety says when one is removed or changed. In the Aperture editor, **Make it a check** under a red check asks Composer to write the check for that mistake, and a new check must catch its own example before it is kept. Patterns that take too long are stopped: the row is then red and names the slowest.

## Inputs

All inputs are optional.

| Input               | Default                    | Description                                                                                                            |
| ------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `run-tests`         | `true`                     | Run `npm run <test-script>`.                                                                                           |
| `test-script`       | `test`                     | The package.json script that runs the tests.                                                                           |
| `test-command`      | detected (below)           | A shell command that runs the tests, such as `pnpm -r test` or `npx turbo run test`.                                   |
| `test-directory`    | the project's folder       | The folder the tests run in, relative to `working-directory`.                                                          |
| `timeout-minutes`   | `10`                       | How long one test run may take. A run that does not finish is amber, and red only when the base finishes in that time. |
| `fail-on`           | `red`                      | `never` reports without failing the step.                                                                              |
| `base`              | the pull request's base    | Branch, tag or commit to compare against.                                                                              |
| `working-directory` | repository root            | The project's folder in a monorepo.                                                                                    |
| `baseline`          | `recompute`                | `cache` stores the base test result by commit and reuses it while that commit stays the base.                          |
| `baseline-dir`      | `.aperture/check-baseline` | Where the cache is written, when `baseline` is `cache`.                                                                |
| `comment`           | `false`                    | Trusted-workflow opt-in only; may update one comment on a verified same-repository pull request.                       |
| `github-token`      | the workflow's token       | What the comment is posted with, and what maintainer mode uses to list other open pull requests.                       |
| `check-registry`    | `true`                     | Look up newly added package names on the public npm registry. Only the package name is sent, never the project's code. |
| `mode`              | off                        | `maintainer` turns on the opt-in reviews below. Each one can also be set in `.aperture/checks.json`.                   |

### Which tests run

With no `test-command`, Agent Check runs the first of these the project has, and only with a tool that is on the runner:

1. The root `test` script (`test-script`), with the package manager the project uses: `npm run test`, or `pnpm`, `yarn` or `bun` from `packageManager` or the lockfile.
2. A monorepo's runner: `turbo run test` (when `turbo.json` has the task), `nx run-many -t test`, `pnpm -r --if-present run test`, or `npm run test --workspaces --if-present`.
3. Python: `uv run pytest` (`uv.lock`), `tox` (`tox.ini`), or `python3 -m pytest` (a pytest config or `conftest.py`).
4. `cargo test --workspace` (`Cargo.toml`).
5. `go test ./...` (`go.mod`).

Nothing found is a skip that says why, never a pass. For Python, Rust and Go projects, a change to those files runs the tests too. `--affected` modes are never used: they need the whole history.

A run that does not finish in `timeout-minutes` is not a failure on its own. It is amber, with the reason, when the base does not finish either (or cannot be run), and red only when the base finishes in that time: then the change made the tests hang or much slower.

### Tests behind another command

When the guess is wrong (a CI job that runs something else), say what runs the tests, with the inputs above or in `.aperture/checks.json`:

```json
{
  "tests": { "command": "npm test --workspaces --if-present", "directory": "." }
}
```

`command` replaces `npm run <test-script>`; `directory` is where it runs, inside the project. The inputs win over the file. The file is read from the base branch, like the project checks, so a pull request cannot swap the command for one that always passes. The base runs the same command when the pull request's tests fail.

Output: `verdict`, `red` or `clear`. Maintainer findings are amber and never change this to `red`.

## Maintainer mode

Opt-in reviews for open-source projects that get a lot of agent pull requests. They are off unless you set `mode: maintainer` or turn them on in `.aperture/checks.json`. Every finding is amber, worth a look and never red, so they cannot fail the step or block a merge on their own. The result stays one verdict and one Maintainer row, not a thread of comments.

- **Possible duplicate**: another open pull request touches largely the same files, has a similar title, or names the same issue. The Action lists other open pull requests through GitHub's API, read-only, with the workflow's token.
- **AI disclosure**: the repository's CONTRIBUTING, `AI_POLICY.md` or pull request template asks for a disclosure (Ghostty-style), and this pull request is from a known agent or left a disclosure checkbox unchecked, with no disclosure in the body.
- **Tests touched**: source files changed and no test file was added, edited or deleted.
- **Diff size**: more files or lines than the project sets (default 40 files or 800 lines; lockfiles are not counted).

Each one can be turned off, and the size can be set, in the same file as project checks:

```json
{
  "maintainer": {
    "duplicate": true,
    "disclosure": true,
    "noTests": true,
    "oversized": { "files": 40, "lines": 800 }
  }
}
```

`"maintainer": true` turns them all on with those defaults. The base branch's file is the one in force, so a pull request cannot turn the mode off to get past it. `/check` reads the same file and runs the same reviews on a public pull request.

```yaml
- uses: hankaws/aperture-agent-check@v1
  with:
    mode: maintainer
```

## On your machine

The same checks run locally, including uncommitted edits:

```bash
npx aperture-agent-check check --base origin/main
```

`--json` prints the result as JSON, and `--no-registry` skips the npm registry lookup. Exit 0 means clear, 1 means a check is red, 2 means the check could not run. To send Claude Code, Cursor, Codex or Copilot back once when a change is red, copy a config from [`packages/agent-check/hooks`](https://github.com/Hankaws/aperture/tree/main/packages/agent-check/hooks).

## What leaves the runner

With `check-registry` on (the default), the action looks up each newly added package name on the public npm registry. It sends only the package name, never your code or the rest of the change. Turn it off with `check-registry: false`. With the legacy trusted-only `comment: true` option, a verified same-repository PR may get one comment through GitHub's own API. The default workflow posts none. With `mode: maintainer` (or the same setting in `.aperture/checks.json`), the Action lists other open pull requests in this repository, read-only, with that token, and only when the duplicate review is on. Agent Check itself needs no Aperture account. Your install and test commands run as ordinary runner code and may make their own network requests; this action does not sandbox them. The badge is a picture GitHub loads from aperturesais.grok.me when someone views the page, through GitHub's image proxy; the runner sends nothing for it.

## What it does not do

- It checks JavaScript and TypeScript (plus JSON, HTML and CSS for parsing). Other languages are listed as not checked.
- Types uses the installed packages' real types when the dependencies are installed before the step (the `npm ci` above), so it reports what your own `tsc` would. Without them, packages are typed loosely and a mistake only a package's types would show is not caught.
- Types runs TypeScript 5.9, or 6.0 when your project is on TypeScript 6 or 7 (the version installed, or else the one a `package.json` asks for). TypeScript 7 is the native compiler and cannot run inside the action; 6.0 is the release that bridges to it, with 7.0's defaults and libraries, so a project on 7 is checked as 6.0 would check it.
- A project over 20,000 files or 200 MB of source is not checked, and says so instead of passing. Over that, a change that is all inside one package (a folder with its own `package.json`) is checked from that package when it is within the limits.
- The base tests run again on every check. Set `baseline: cache` to keep that result for the base commit, which is the per-branch option when the base is not moving. The default stays `recompute`. A GitHub-hosted runner starts empty each time, so keep the folder between runs with `actions/cache`, before this step:

  ```yaml
  - uses: actions/cache@v4
    with:
      path: .aperture/check-baseline
      key: aperture-check-baseline-${{ github.event.pull_request.base.sha }}
  ```

## Badge

The job summary shows a result badge. That badge links the pull request on [Aperture's public checker](https://aperturesais.grok.me/check), so anyone reviewing it can open it there. To add a static badge to your own README:

```markdown
[![Checked by Aperture Agent Check](https://img.shields.io/badge/checked%20by-Aperture%20Agent%20Check-7c3aed)](https://aperturesais.grok.me/bot?tab=check)
```

## How good is it

These are the checks the [Aperture benchmark](https://aperturesais.grok.me/benchmark) measures on 48 edits an agent might make. With the tests run, they stop 27 of the 27 mistakes a check can see. Without running anything, 20 of the 33 bad edits. 1 of the 15 correct edits is flagged.

The source is in [Hankaws/aperture](https://github.com/Hankaws/aperture/tree/main/packages/agent-check); `dist/` here is built from it.

## License

[MIT](https://github.com/Hankaws/aperture-agent-check/blob/main/LICENSE) for Aperture’s own code. The built Action includes `dist/LICENSE`, `dist/THIRD_PARTY_NOTICES.md` and a dependency notice inventory in `dist/licenses/manifest.json` with the retained license/notice files beside it. Bundled dependencies keep their own terms.
