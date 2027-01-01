# Aperture Agent Check

[![npm](https://img.shields.io/npm/dw/aperture-agent-check)](https://www.npmjs.com/package/aperture-agent-check)

**Open-source, deterministic checks for AI agents' pull requests.**

The same checks the [Aperture](https://aperturesais.grok.me) editor and the
[GitHub Action](https://github.com/marketplace/actions/aperture-agent-check)
run: parse, imports, types, the project's tests, and safety. Nothing is
uploaded. The change is read from git on this machine.

## Install

```bash
npx aperture-agent-check check --base origin/main
```

Or add it to a project:

```bash
npm install -D aperture-agent-check
npx aperture-agent-check check --base origin/main
```

`check` looks at the current working tree against a base branch: commits,
staged and unstaged edits, and untracked files. The default base is
`origin/main`. Pass `--base main` if you only have a local main branch, or
fetch the upstream first so `origin/main` exists.

The `check` command is optional when you already pass flags:
`npx aperture-agent-check --base origin/main` does the same thing.

## Options

| Flag                    | What it does                                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------------------- |
| `--base <ref>`          | Branch, tag or commit to compare against (default: `origin/main`)                                       |
| `--cwd <dir>`           | Project folder (default: the current directory)                                                         |
| `--no-tests`            | Skip the project's tests                                                                                |
| `--test-script <name>`  | `package.json` script that runs the tests (default: `test`)                                             |
| `--test-command <cmd>`  | Shell command that runs the tests, e.g. `"pnpm -r test"` (default: detected, see the Action's README)   |
| `--test-dir <dir>`      | Folder the tests run in, relative to `--cwd` (default: the project folder)                              |
| `--timeout-minutes <n>` | How long one test run may take (default: `10`). Not finishing is amber, red only when the base finishes |
| `--fail-on red\|never`  | Exit 1 when a check is red (default: `red`). `never` only reports                                       |
| `--json`                | Print the result as JSON on stdout                                                                      |
| `--help`                | Print usage                                                                                             |

Without `--test-command` or `--test-dir`, `tests.command` and
`tests.directory` in `.aperture/checks.json` on the base are used, when set
(see the Action's README).

Install the project's dependencies first. Types then uses the real package
typings, and the tests can run: when `package.json` declares packages and
they are not installed, or only some are, Tests is amber and says which are
missing. It is red when the change edits what gets installed (a lockfile,
`.npmrc`, or a `package.json`'s packages), so the base's install is not the
one failing. Pass `--no-tests` to check without them.

Types runs TypeScript 5.9, or 6.0 when the project is on TypeScript 6 or 7
(the version installed, or else the one a `package.json` asks for).
TypeScript 7 is the native compiler and cannot run inside the bundle; 6.0 is
the release that bridges to it, with 7.0's defaults and libraries.

## Exit codes

| Code | Meaning                                                                  |
| ---- | ------------------------------------------------------------------------ |
| 0    | Clear, or red with `--fail-on never`                                     |
| 1    | A check is red                                                           |
| 2    | The check could not run (bad flags, no git base, or an unexpected error) |

`--json` writes an object with `verdict`, `exitCode`, `text`, `meta` and
`rows` on stdout. A run that could not start writes `{ "error", "exitCode": 2 }`
instead, still on stdout, and exits 2.

## Stop hooks

To send an agent back once when the check is red, copy a config from
[`hooks/`](./hooks) into the project:

- **Claude Code** — `.claude/settings.json` (`Stop` hook). [Docs](https://code.claude.com/docs/en/hooks).
- **Cursor** — `.cursor/hooks.json` (`stop` hook). [Docs](https://cursor.com/docs/hooks).
- **Codex** — `.codex/hooks.json` (`Stop` hook). [Docs](https://learn.chatgpt.com/docs/hooks).
- **GitHub Copilot** — `.github/hooks/aperture-agent-check.json` (`agentStop`). [Docs](https://docs.github.com/en/copilot/reference/hooks-reference).

The hook command is:

```bash
npx --yes aperture-agent-check hook --adapter claude
```

Use `--adapter cursor`, `codex` or `copilot` for the others. How each
adapter blocks or feeds findings back is in [hooks/README.md](./hooks/README.md).

## GitHub Action

The same bundle is the [Aperture Agent Check](https://github.com/marketplace/actions/aperture-agent-check)
GitHub Action. Source lives in this package; `dist/` in
[Hankaws/aperture-agent-check](https://github.com/Hankaws/aperture-agent-check)
is built from it.

## Publishing to npm

This package is not published from pull requests. A workflow publishes it
when a tag `agent-check-v*` is pushed, with provenance. The tag must match
`version` in this `package.json` (for example `agent-check-v1.0.0` for
`1.0.0`). See `.github/workflows/publish-agent-check.yml` in the repository
root.

## Distribution notices

The published package includes `dist/LICENSE`, `dist/THIRD_PARTY_NOTICES.md` and `dist/licenses/manifest.json` with the retained license and notice files for the bundled code and copied compilers. Bundled dependencies keep their own terms.
