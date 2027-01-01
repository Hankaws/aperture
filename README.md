# Aperture

Open-source, deterministic checks for AI-assisted pull requests. Keep your
editor. Add a check for mistakes, weakened tests and checks that could not run.

**[Check a public pull request, free](https://aperturesais.grok.me/check).** Paste a
public GitHub PR link, or [try our demo PR after its fix](https://aperturesais.grok.me/check?pr=Hankaws/aperture/67).
No Aperture account, API key or installation needed. The public checker reads
changed code; it does not execute the PR's code, run the project's TypeScript
compiler or execute its tests.

## What the checks caught in Aperture itself

- During checkout hardening ([PR #865](https://github.com/Hankaws/aperture/pull/865)),
  Agent Check [flagged two removed tests](https://github.com/Hankaws/aperture/actions/runs/53158979998/job/164614995495).
  We restored the test coverage before merging and
  [the check reported nothing red](https://github.com/Hankaws/aperture/actions/runs/53160043600/job/164618513529).
- In an intentional [demo PR #67](https://github.com/Hankaws/aperture/pull/67),
  Agent Check [caught a missing function argument](https://github.com/Hankaws/aperture/actions/runs/38293840188/job/114960053286).
  After adding it, [the check cleared](https://github.com/Hankaws/aperture/actions/runs/38295070483/job/114964068796).

These are results from Agent Check in GitHub Actions on our own repository,
not customer results. These Action runs did not execute tests; the public
checker does not run the project's compiler or tests either.

## Help us test it

We're looking for five developers to try the public checker on any public PR.
Would the result change what you review next? Was anything unclear, missing or
incorrect? [Open a feedback issue](https://github.com/Hankaws/aperture/issues/new?title=Public%20PR%20checker%20feedback)
or, to volunteer for a separate recorded editor demo, comment “solo” or “team”
on the [beta invitation](https://github.com/Hankaws/aperture/issues/836).
Posting requires a GitHub account. Please keep private code, credentials and
personal details out of public issues.

## Other ways to use Aperture

- **[Open the editor](https://aperturesais.grok.me/app)** — plan, stage and review AI-assisted changes before applying them. For a recorded, no-key demo on your computer, [follow the steps below](#try-it-in-a-minute-no-api-key-needed).
- **[Aperture Agent Check](https://github.com/Hankaws/aperture-agent-check)** — run the checks in GitHub Actions on your own runner, including project types and tests where supported. No Aperture account or model key needed.
- **[Aperture Bot](https://github.com/Hankaws/aperture-bot)** — give the bot a task in GitHub and let it propose a checked change using your runner and model key.

The source supports proposing an Agent Check workflow from a public result
with **Check every new change**. Hosted setup may lag the source; check generated
workflow permissions and checkout credential handling against the current
Agent Check instructions before merging. The public checker needs neither
workflow setup nor a GitHub connection.

![Aperture demo, 25 seconds. It opens on "Every change, checked before you apply it." and then walks through four steps in the editor. 01 Plan: Composer reads your code and posts a plan, and nothing is written yet. 02 Check: five checks run on the staged edit (parses, imports, types, preview, tests). 03 Tests: a test that was already failing before the edit is marked as such, not blamed on it. 04 Apply: nothing touches your files until you apply it.](docs/demo.gif)

**[▶ Watch the 30-second demo on YouTube](https://www.youtube.com/watch?v=4nLOAsB6W8A)**

**Hosted site:** [aperturesais.grok.me](https://aperturesais.grok.me). For a reproducible recorded demo that calls no model, use the local instructions below. To use a real model in the hosted editor, sign in and add your own key in Settings; your provider bills you.

## Try it in a minute, no API key needed

Needs Node 22.13 or a newer 22.

```sh
git clone https://github.com/Hankaws/aperture.git
cd aperture
npm ci
npm run demo
```

Open <http://localhost:8080/app> and click **Try the demo**, then
**Fix the off-by-one in listTasks**, then **Build it**.
Watch the plan, the staged diff and the checks. The demo
project ships with three known bugs and one failing test for each. The fix
makes its own test pass, and the other two still fail, so the Tests check is
amber: "already failing before this change", not blamed on the edit. Click the
chip to see the run. The other two suggested tasks fix the other two bugs the
same way.

This works on Linux, macOS and Windows. The demo plays back recorded agent
runs on the built-in demo project (`harbor-api`) instead of calling a model
(`APERTURE_MODEL=replay`), so it exercises the whole product and costs nothing.
It skips sign-in (`VITE_AUTH_ENABLED=false`) and uses a local in-process
database (PGlite), so nothing else needs setting up. Only your own computer can
open it.

For the same recorded demo without the Grok environment wrapper, in a trusted
clean checkout use:

```sh
npm run portable:demo
# Optional explicit port (1024–65535):
npm run portable:demo -- --port 8081
```

Open <http://127.0.0.1:8080/app> (or your chosen port). This launcher binds only
to that IPv4 loopback address, does not read `.grok/app-env.json`, and passes
only a small set of OS variables plus fixed replay settings to its Vite process.
On Windows the child receives empty masks for OS-injected parent profile and
search-path variables; on macOS it discards the exact system-injected
`__CF_USER_TEXT_ENCODING` preference before checking its environment.
It refuses database or Grok/Vercel deployment configuration and root `.env`, `.env.local`,
`.env.development` or `.env.development.local` files, without reading their
contents. Use a separate clean checkout and terminal rather than changing or
removing your existing configuration. Do not change these settings in the
checkout while the demo runs or expose it through a tunnel or proxy.

This is a local replay entry point, not a network sandbox or an independent
runtime yet: the existing app and template plugins still run, so public checker
requests can reach GitHub and the branding may load external resources. No model
key or shared database is needed. The existing `npm run demo` and Grok hosting
workflow are unchanged.

To build a relocatable **local replay artifact**, use a fresh disposable checkout
with its own `npm ci` installation, not a checkout used for Grok preview or
production builds:

```sh
npm ci
npm run portable:build
```

The command prints a new artifact path under `artifacts/portable-node/`. Copy
that output directory as a whole to a trusted location; it includes the traced
runtime, the three verified PGLite resources, and license notices. Run the
printed **launch.mjs** command using Node 22, for example:

```sh
node artifacts/portable-node/build-XXXXXX/output/launch.mjs
# Optional explicit port:
node artifacts/portable-node/build-XXXXXX/output/launch.mjs --port 8081
```

The build uses the pinned Nitro Node middleware preset, not Grok's Vercel build,
and never runs the repository's database migration command. It refuses existing
production-mode dotenv files, additional Nitro config (including a root `.config`
directory), or a previous Nitro
preview pointer, and only clears the pointer created by its own build. It does
not reuse or delete another output directory. The isolated runtime validates the
artifact's file manifest before loading the app; this detects missing or changed
files in a trusted local artifact, but is not a signature or authenticity proof.

The launcher owns one IPv4 loopback listener at the selected port. Use
`http://127.0.0.1:8080/app` (or the selected port) directly; it rejects unrelated
Host/Origin headers, forwarding headers and non-replay request methods. Only a
same-origin POST is accepted for replay operations. It does not accept shared
database or Grok/Vercel deployment configuration. Do not use a proxy/tunnel,
change the checkout during the build, run the internal middleware entry directly,
or use this demo as a production server. PGLite is disposable, all data resets
when the process stops, and normal public checker/branding network requests
remain possible. The development and Grok deployment workflows are unchanged.

### Verify a standalone build

With the checkout's dependencies and Playwright Chromium installed, run
`node scripts/smoke-portable-node.mjs <output-directory>` on a trusted build
from this checkout. Keep port 8098 free. The test copies the build to a
temporary folder, starts its launcher there and checks the embedded database,
migration count and request guards. Chromium opens the recorded demo and
stages the sample fix with off-origin browser HTTP requests blocked (not a server
network sandbox). The original output stays in place when running this local
command.

The [Standalone replay workflow](.github/workflows/portable-node.yml) runs
this check on all pull requests, on pushes to main, and on manual runs.
Its Linux job creates a separate disposable build tree and removes it before
launching the copied artifact, so the original build path cannot satisfy
runtime lookups. It never publishes the artifact or deploys the app.

## What it does

- **Plan, then build.** Composer reads the code, posts a plan, and waits for
  **Build it**. You can reword, reorder, remove or add steps first. Edits
  arrive as staged diffs you keep or skip file by file. Nothing touches your
  files until you apply. Turn off **Plan first** to have Composer edit
  straight away; either way, nothing is applied until you Apply.
- **Changes wait side by side.** A task you start while another's change waits
  gets its own copy, with a tab above the files. Applying one leaves the others
  waiting. It drops one only when that answers the same task, or has nothing
  left to put in. You see its name before you press Apply, and Undo brings it
  back.
- **An agent board.** Every run (its plan, Build it, the test runs and
  automatic fix that answer it) is one card: working, needs you, review or
  done, with background jobs alongside. Two runs with staged changes can be
  compared side by side, file by file (Ctrl/Cmd+Shift+B).
- **Background runs.** Send a task with the clock button (or
  Ctrl/Cmd+Shift+Enter) and keep working; up to three run at once, beside
  whatever Composer is doing on screen. Each works on a copy of your files
  as they were when it started, in this tab, with any model, including the
  replay demo and a model on your own computer. When the agent finishes, the
  change goes through the same checks as any other: parse, imports, tsc,
  the tests and your stage hooks. A red check goes back to the agent once.
  Then the run waits on the agent board under Review.
  - **Open** brings it into Composer as its own run, staged and unapplied.
    If you changed the same file meanwhile, your edits and the run's are
    merged. Its change joins the one that waits for Apply, or gets its own
    copy where both changed the same lines.
  - If you changed the very same lines, you pick whose to keep before you
    apply.
  - A run that was working when the tab closed says so after the reload; it
    does not resume. External agents (ACP) still run as server jobs on Pro.
    A finished job opens the same way.
- **Best of 3, judged by the checks.** Type a task and pick **Best of 3**
  from the + menu: it shows what three runs cost on your key, then runs the
  task three times in the background, each checked like any other run. The
  agent board ranks the attempts by what the checks found (fewer red, clear
  on the first try, fewer amber, more checks passed, then the smaller
  change) and says why the best one won. Compare any two side by side, or
  open the best for review and Apply. Each one you open is a copy, and
  keeping one drops the others.
- **Check results on every change.** Checks computed from the staged change itself:
  - **Parses**: the changed code, markup and JSON files parse.
  - **Imports resolve**: every import in the changed scripts resolves.
  - **Types**: the real TypeScript compiler, run in a worker in your tab on
    the staged change. It checks the changed files and the files that depend
    on them (importers, files that re-export them, and their importers in
    turn, up to 40), against the whole project and its `tsconfig.json`, so a
    change that breaks a caller in another file is caught. An error the files already had
    is shown amber, not blamed on the change. The editor has no
    `node_modules`, so packages are typed `any` (their types are not there to
    check against), and so are Node's and a test runner's globals; implicit
    `any` is not reported for the same reason. The compiler (about 1.3 MB
    compressed) loads the first time a Composer turn starts in a TypeScript
    project and is reused after that. If it cannot run (a project over 600
    TypeScript files, say), a lighter check that reads each file on its own
    stands in, and the row says so. A repository that size, or an older one
    with years of files, belongs on Agent Check rather than in the browser
    tab: it reads up to 20,000 files (200 MB) and typechecks up to 3,000 (30 MB)
    on your runner, with the installed packages' real types. `/benchmark`
    publishes both limits, including a 601-file project the editor refuses
    and Agent Check still accepts. Counted the same way, nestjs/nest at
    [`de2574e`](https://github.com/nestjs/nest/commit/de2574ef7c91ddd220bac38f767cff5a7612fd99)
    (13 Oct 2026) is 2,111 TypeScript files: the editor refuses it and Agent
    Check still reads it. `/benchmark` has the count.
  - **Preview renders**: the staged page renders, without errors and not blank.
    Until you apply the change, it loads nothing from other sites. The row names
    the ones it asks for, and the preview has **Load them now**.
  - **Tests**: the project's tests pass.
  - **Safety**: red for a key or token written into the code (GitHub, AWS, xAI, OpenAI, Anthropic, Google, Slack, Stripe, a private key) or values written into a `.env` file, and for a check switched off: `// @ts-nocheck`, `strict` loosened in tsconfig, a lint or typecheck script emptied or ended with `|| true`, a linter switched off or told to leave out every file. Amber, to look at and not held, for a new dependency, one installed from a URL, an install script, an edited CI workflow, a lockfile that moved with no dependency change, a new `@ts-ignore` or `eslint-disable`, and lint rules turned off, down to a warning or taken out, or files left out, in the settings of ESLint, Biome or Oxlint. Safety reads every changed text file, code or not, so a key in a workflow, a YAML config, a `.pem` or a Python script is red too. A key is never repeated, only its kind and line.
  - **Project checks**: your project's own rules, in `.aperture/checks.json`: a pattern for one line, the files it applies to, the line it was made to catch, and what to write instead. Each line a change adds is read against them, code or not, so a mistake you have seen once is red every time after; Agent Check and Aperture Bot read the same file. The checks in force are the ones the project already has, so a change cannot remove one to get past it, and Safety says when one is removed or changed. **Make it a check** under a red check asks Composer to write the check for that mistake, and a new check must catch its own example before it is kept. Patterns that take too long are stopped: the row is then red and names the slowest.

  A check that could not run says why. It never shows as a pass.

  **A review guide.** Under the checks, every staged change says where to
  start reading and why: each file in order of risk (changes the tests, the
  CI or the dependencies, touches sign-in or billing code, deletes a file,
  changes what other files import, is large, or was edited without the agent
  reading it first), with the plan step that made it, and the files the agent
  read without changing. Open PR can add the same receipt to the pull
  request's description.

  **Visual proof.** When a staged change touches a page, the check strip
  shows it before and after, side by side, at desktop or phone width, with
  what changed outlined and how much of the page moved. A change that makes
  the page scroll sideways where it did not is said in so many words. The
  pictures are drawn in your tab from the files: no model, nothing sent.

  **A fix starts from the evidence.** When a check is red, the fix turn
  (the automatic one, Send back, a background run's fix) gets what the
  editor saw, not only one line:
  - every new issue;
  - a failing test's message and its stack, mapped back to your files and
    lines;
  - the code around the line where it broke.

  A second try that is still red is not applied. The replay demo shows it:
  ask Composer to make `listTasks` return a number, Send back, and the change
  stops. A clip of that is
  [`public/caught-a-bad-change.webm`](public/caught-a-bad-change.webm).

  The live preview's script errors are shown at the line of your script
  file that threw, and every Composer turn is told about them.

  **How well they work** is measured on the `/benchmark` page: 48 staged
  edits, 33 with a mistake and 15 correct, across four small projects in
  TypeScript and plain JavaScript, put through these checks. Every case is
  listed there, misses and false alarms included, and `npm run bench`
  reproduces it.

- **Tests in the browser.** `npm run test` runs in a sandboxed Worker in your
  tab. This covers `node`, `node --test` and `tsx` scripts, with `node:test`
  and `node:assert`. It also covers Vitest and Jest: `describe`, `it`,
  `expect`, mock functions, `vi.mock` and `jest.mock`, and fake timers. A
  Vitest or Jest config is honoured when it only picks test files or turns
  on globals. A DOM environment, plugins, aliases, setup files and snapshots
  need a real Node. The sandbox blocks all network access, so code the agent
  just wrote cannot reach the app or anything else.
  - If a test fails, it is re-run on your current files. A failure that was
    already there is reported as such.
  - A new failure goes back to the agent once to fix.
  - The agent runs them too. When it calls `run_script` for a script the
    browser can run, the tests run in your tab after its turn, and the
    output goes straight back to it as the next turn. It can check a fix,
    see a failure and try again, at no cost, up to three runs per task.
  - Projects that need a real Node can run in Vercel Sandbox instead. The
    sandbox can reach only the package registries (`registry.npmjs.org`,
    `*.npmjs.org`, `registry.yarnpkg.com`) and `codeload.github.com` for
    tarballs an install downloads. It is given no secrets. A run that asks
    for any other host, or for a token or key in its environment, does not
    start until that run is explicitly approved.
- **Hooks.** `.aperture/hooks.json` names project scripts that run by
  themselves, in the same sandboxed browser runner as the tests:

  ```json
  { "hooks": [{ "run": "check:store", "files": ["src/**"], "on": ["save", "stage"] }] }
  ```

  - On `save`, Ctrl/Cmd+S on a matching file runs the script, and the status
    bar shows the result. If it fails, **Fix with Composer** is offered.
  - On `stage`, the script is one more row in the check strip for any staged
    change to a matching file. Red holds Apply like any other check, and a
    script that needs a real Node is shown as not run.
  - Hooks are read from the applied files, so a staged change cannot switch
    off the hook that judges it.

- **Rules for some files.** A Markdown file in `.aperture/rules/` with
  `files: tests/**` in its front matter is given to Composer only when a turn
  touches a matching file: the open file, an `@` mention, or a file the agent
  reads or edits. Test conventions stay out of a CSS change, and the message
  lists the rules it followed. `globs:` (as in Cursor) works too. A rule with
  no files applies to every turn. The command palette has **Add a rule for
  some files** and **Edit hooks**. The demo project ships with one hook and
  two rules.
- **Design mode.** Click an element in the preview to work on it. No model
  needed for the first two tabs:
  - **Style** edits the CSS rule behind the element: colours (or one of
    the page's tokens), size, weight, spacing, corners. The change goes
    into your stylesheet and the preview updates at once.
  - **Theme** edits the page's design tokens (`:root { --accent: … }`) and
    has one-click themes.
  - **Notes** sends what you want changed to Composer, along with the
    rules that style the element and the page's tokens.
  - Every edit session is one undo step, and the preview can be shown at
    phone and tablet widths.
- **Lessons for this project are in the project.** Saving one writes
  `.aperture/lessons.md`. Sending to GitHub includes that file unless you
  leave it out, and Aperture Bot reads it from the default branch. The notes
  are not rules: they cannot allow a write. A note saved for every project
  stays on the account. It is not in the file, and it is not a bot rule.
- **Pull requests driven to green.** After **Open PR**, the status bar shows
  the pull request's CI. When a check fails, the dialog lists where GitHub
  pinned it and the end of the job's log. **Fix with Composer** sends all of
  that to Composer; you review and apply the fix as usual, then push it to
  the same pull request and the checks are watched again. Each step is a
  click.
- **Your layout.** Every panel resizes and moves. The preview can dock right,
  below or full-screen, and the sidebars can swap sides.
- **Any model.** Your own key for Grok, OpenAI, Anthropic, Gemini or DeepSeek
  (Settings → Models). The app does not spend a shared Grok key.
- **A model on your own computer, even on the hosted site.** Settings →
  Models → **This computer** points Composer at Ollama or LM Studio on
  `localhost`. The agent loop then runs in your browser tab and calls the
  model directly, so a turn never passes through Aperture's server and costs
  nothing. Ollama has to allow the page first:
  `OLLAMA_ORIGINS=https://your-aperture-address ollama serve` (on a Mac with
  the Ollama app, `launchctl setenv OLLAMA_ORIGINS "…"`, then restart it). Pick
  a model that can call tools, such as `qwen2.5-coder` or `llama3.1`. A crew
  and the sandbox's script runs stay on the server, so a local turn builds
  alone and checks with the browser test runner. Its TypeScript tools
  (references, renames) use the compiler in your tab.
- **The checks, for any agent.** Aperture is also an MCP server. Make a token
  under Settings → Agents → **Connect an agent** and point Grok Bot, Claude
  Code, Cursor or any MCP client at `/api/mcp`. Its one tool, `check_change`,
  takes the project and a change and answers with Parses, Imports resolve,
  Types (the real compiler, new errors only), whether the change tampers
  with the tests, and Safety, the same verdicts the editor gives. Nothing is run or kept,
  so the agent runs its own tests. Free on every plan. `/agents` has the
  setup for each agent and a real answer.
- **Aperture Agent Check, for every pull request.** The same checks as a
  GitHub Action (`packages/agent-check`): add one step, and every pull
  request, an agent's or yours, gets Parses, Imports resolve, Types with
  your installed packages' real types, your own tests, and Safety, with red lines
  on the files it changed. An opt-in maintainer mode adds amber reviews for
  possible duplicates, a missing AI disclosure, code with no test, and an
  oversized diff. It runs on your runner; nothing leaves it except the names
  of newly added packages, looked up on the npm registry, a comment you ask for,
  and, in maintainer mode, a read-only list of other open pull requests.
  The same checks run locally with `npx aperture-agent-check check --base origin/main`,
  and [stop hooks](packages/agent-check/hooks) send Claude Code, Cursor, Codex
  or Copilot back once when a change is red.

## Using a real model

Start the app with `npm run dev` instead of `npm run demo`. Sign in and add your own key under **Settings → Models**.

Registration can use Google directly. Set `VITE_AUTH_ENABLED=true` at build and runtime, `BETTER_AUTH_URL` to your public HTTPS origin and `BETTER_AUTH_SECRET` to a stable random secret of at least 32 characters. Where the host sets these already, as Grok App Builder does, leave them as they are: saved projects and keys are locked with that secret. Set `APERTURE_GOOGLE_CLIENT_ID` and `APERTURE_GOOGLE_CLIENT_SECRET` on the server only. Register `https://YOUR_HOST/api/auth/callback/google` as the Google web client redirect URI. Restart and verify sign-in and sign-out with a test account before inviting users. A complete direct Google configuration takes precedence for Google sign-in; X continues through the Grok broker when that broker is configured. Without a complete direct Google configuration, broker sign-in stays unchanged. Email/password registration remains closed.

## Configuration

Everything is optional for local use. Set these in your shell or your host's
environment settings, never in a committed file.

| Variable                                                                                                                                                                                               | What it does                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APERTURE_MODEL=replay`                                                                                                                                                                                | Recorded runs instead of a model; no key, no cost                                                                                                                                                                                                                                             |
| `VITE_AUTH_ENABLED=false`                                                                                                                                                                              | No sign-in. Each browser gets its own anonymous workspace, settings and keys; the plan and usage limits are shared by all anonymous visitors                                                                                                                                                  |
| `DATABASE_URL`                                                                                                                                                                                         | Postgres for accounts and saved work. Without it, an in-process PGlite database, gone when the server stops. A build that was given one, and a site published by Grok App Builder, never fall back to that: they save nothing, and `/api/health` says why                                     |
| `APERTURE_CLOSED=1`                                                                                                                                                                                    | Closes the whole site for a repair: every page says so, and nobody can sign in, read or save. The database stays as it is. With `restore` instead of `1`, a nightly copy can be put back meanwhile                                                                                            |
| `VITE_BACKUP_REPOSITORY`, `VITE_BACKUP_KEY`                                                                                                                                                            | A nightly copy of the database, locked with your own key and fetched by a private GitHub repository. Set both when you build; what they are is in [docs/backup.md](docs/backup.md)                                                                                                            |
| `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`                                                                                                                                                                | Session signing and the public URL when sign-in is on                                                                                                                                                                                                                                         |
| `APERTURE_SECRETS_KEY`                                                                                                                                                                                 | Encrypts saved API keys and tokens: any string of 32 or more characters, kept somewhere safe. Without it they are encrypted under `BETTER_AUTH_SECRET`, and changing that secret makes them unreadable. Set it in every environment that shares the database                                  |
| `APERTURE_SECRETS_KEY_PREVIOUS`                                                                                                                                                                        | The old value while you rotate `APERTURE_SECRETS_KEY`: still read, and saved secrets move to the new key                                                                                                                                                                                      |
| `APERTURE_ADMIN_OWNER_EMAILS`                                                                                                                                                                          | Who may open `/admin` and give others a role there: addresses with commas between them. Counts for an account whose email is confirmed, as signing in with Google does. Nobody can open `/admin` without it                                                                                   |
| `APERTURE_CREDENTIALS_NOT_BEFORE`                                                                                                                                                                      | Only after restoring the database without the isolated replay: a past UTC time (`2026-01-31T09:00:00Z`). Sessions, agent tokens and sandbox approvals issued earlier are refused. A malformed value refuses all of them. See `docs/credential-recovery.md`                                    |
| `APERTURE_ADDRESS_HEADER`                                                                                                                                                                              | The header that limits read a visitor's address from, when the server in front of the site writes one of its own: Cloudflare's is `cf-connecting-ip`. Without it, `x-forwarded-for`. How to tell which is right is in [docs/live-site.md](docs/live-site.md#each-visitor-by-their-own-address)|
| `GROK_AUTH_ISSUER`, `GROK_AUTH_CLIENT_ID`, `GROK_AUTH_CLIENT_SECRET`                                                                                                                                   | "Continue with Google" and "Continue with X", the only way to make a new account. Only apps hosted by Grok App Builder have these. Email and password sign-up is closed; accounts that already have a password still sign in without them                                                     |
| `APERTURE_TEST_PASSWORD_ACCOUNTS`                                                                                                                                                                      | Test only. A JSON list of `{ "email", "password", "name" }` password accounts the launch smoke signs in with, since it cannot sign up. Ignored unless there is no `DATABASE_URL` and `BETTER_AUTH_URL` is a loopback address, so it cannot turn on in a deployment                            |
| `GROK_PREVIEW_CLIENT_ID`, `GROK_PREVIEW_CLIENT_SECRET`                                                                                                                                                 | Optional. Lets "Sign in with Grok" work in the App Builder live preview (`*.grok-sandbox.com`) when the host does not inject `GROK_AUTH_*`. The id defaults to `grok_preview`. If the secret is unset, preview sign-in stays off; production is unchanged                                     |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`                                                                                                                                                             | "Connect with GitHub" on the Bot page, Settings and the editor's Open GitHub, instead of a pasted token. From a GitHub OAuth app (GitHub, Settings, Developer settings, OAuth Apps) whose callback URL is your site plus `/api/github/callback`. Without them, people paste a token as before |
| `APERTURE_LOCAL_ENDPOINTS`                                                                                                                                                                             | `1` lets a custom model endpoint on `http://127.0.0.1` (Ollama, LM Studio) be called from a production server you run yourself. On by default in local dev, off when deployed: there, loopback is the server itself, not your machine                                                         |
| `APERTURE_SANDBOX=vercel-oidc`                                                                                                                                                                         | Lets the agent run projects in Vercel Sandbox, when deployed on Vercel                                                                                                                                                                                                                        |
| `VERCEL_SANDBOX_TOKEN`, `VERCEL_TEAM_ID`, `VERCEL_PROJECT_ID`                                                                                                                                          | Vercel Sandbox from any other host                                                                                                                                                                                                                                                            |
| `VITE_POLAR_CHECKOUT_PRO`, `VITE_POLAR_CHECKOUT_TEAM`                                                                                                                                                  | Unused. The pricing page starts a Polar checkout on the server. Setting these does not open checkout. |

Don't set `VITE_AUTH_ENABLED=false` together with `DATABASE_URL`. The app
refuses that combination on purpose, so a shared database is never opened
without sign-in.

### Selling Pro and Team

Pro and Team are on sale on the hosted site: Pro is $12 a month and Team is $29
per seat a month, with a minimum of two seats. `paidPlansForSale` in
`src/lib/billing/plans.ts` opens and closes the sale. A subscription that exists
goes on either way. Polar (polar.sh) is the
merchant of record and handles payment and VAT. A self-hosted deployment does
not sell these plans.

New purchases always start through the signed-in account's server checkout.
The former static `VITE_POLAR_CHECKOUT_PRO` and `VITE_POLAR_CHECKOUT_TEAM` links
are ignored; set up the hosted server's Polar billing configuration instead.
A missing availability read disables new purchases, and turning off
`APERTURE_BILLING_ENABLED` (or live approval) blocks new checkout sessions on
the updated deployment. Existing subscribers can still manage or cancel their
own subscriptions. Links previously issued by Polar or older builds, and
provider-side billing actions, are outside this switch: retire old public links
and manage outstanding sessions at Polar if sales must stop there too.

## Development

```sh
npm run demo       # the demo on http://localhost:8080, no key and no sign-in
npm run dev        # the app on http://localhost:8080
npm test           # every *.test.ts / *.test.mjs, no build step
npm run typecheck
npm run lint
npm run build      # production build
```

CI runs `npm ci`, the demo, the tests and Agent Check on Windows and macOS
as well as on Linux.

CI also runs the replay demo end to end in Chromium against a production
build (`scripts/e2e-demo.mjs`; how to run it locally is in
`AGENTS.project.md`), and the signed-in visitor path with `npm run build &&
npm run smoke` (`scripts/smoke-visitor.mjs`).

Read [`AGENTS.project.md`](AGENTS.project.md) before changing things. It lists
the traps in this codebase that type-check cleanly and then fail at runtime,
and how each one is verified.

| Path                  | What lives there                                              |
| --------------------- | ------------------------------------------------------------- |
| `src/components/ide/` | The editor UI: panels, review strip, checks, Composer         |
| `src/lib/agent/`      | The agent loop, tools, plan/build phases and the replay model |
| `src/lib/runner/`     | The in-browser test runner                                    |
| `src/lib/workspace/`  | Files, staged edits, checks, preview rendering                |
| `src/lib/sandbox/`    | Verify runs in Vercel Sandbox                                 |
| `src/lib/indexer/`    | Code search that the agent uses                               |

See [CONTRIBUTING.md](CONTRIBUTING.md) to send a change, and the
[adoption, demo and positioning guide](docs/phase-8-adoption-demo-positioning.md)
for a demo you can repeat and a map of the documents.

## License

Aperture's code is under the [MIT License](LICENSE). Some scaffolding comes
from the Grok App Builder template and is not covered by it. See
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
