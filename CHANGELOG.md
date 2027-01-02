# Changelog

What changed in Aperture, newest first. Every pull request adds its line
under **Unreleased**; the site shows this file at `/changelog`. A heading
with a version number records the prepared release and date; an explicitly
withdrawn entry was never published. Release notes are every line from there
down to the previous version.

## Unreleased

### Added

- **Run a standalone replay demo.** `npm run portable:build` packages Aperture for use from a local folder, with an integrity check before startup and a loopback-only listener. ([#856](https://github.com/Hankaws/aperture/pull/856))

- **Run the local recorded demo without the Grok environment wrapper.** `npm run portable:demo` uses fixed replay settings and an explicit loopback listener, refusing database/deployment or dotenv configuration. The existing Grok deployment workflow is unchanged.

- **Go back to the project you had before.** Without an account, opening another folder or repository threw the open project away, and what was typed in a tab you closed could not be reached. Both stay in the browser now: the Open project menu lists the last three you replaced and those of other tabs, and opens them as they were, with the conversation. With an account, it lists what has not been saved there. ([#847](https://github.com/Hankaws/aperture/pull/847))
- **Confirm the email of an older password account.** An account made with a password never had its address confirmed, so Google could not sign in to it and staff could not open `/admin` with it. Settings → Plan now offers Confirm with Google: sign in with your password, add the Google account with the same address, and both open the account from then on. A sign-in with Google from outside still never joins an unconfirmed account. ([#843](https://github.com/Hankaws/aperture/pull/843))

### Changed

- **Self-host Aperture without billing.** Community builds no longer include checkout, paid team seats or subscription webhooks. [#868](https://github.com/Hankaws/aperture/pull/868)

- **Aperture team-bot roles use new native focus presets.** The eight familiar role choices now offer Aperture-specific instructions grounded in read-only evidence and task proposals. Existing saved bot focuses are unchanged, and earlier third-party attribution remains.

- **Admin is in the Settings navigation for staff.** It follows Appearance and opens the administration console; other accounts do not see it. ([#844](https://github.com/Hankaws/aperture/pull/844))

### Fixed

- **Keep community project execution refused when its policy cannot be verified.** A database or credential-policy failure while checking a saved project now returns a safe explanation without exposing database details or starting a run.

- **Agent Check distinguishes moved tests from unrelated replacements.** Only evidence-linked declarations get move credit, so adding a different suite cannot hide deleted tests. Synthetic skip/todo data no longer masquerades as skipped tests, while typed test controls still count.

- **Keep community deployments out of commercial hosting.** Refuse paid-service configuration before startup or migration, test that preparing GitHub cleanup leaves a refused account untouched, and never start a billed sandbox diagnostic from the community site.

- **Hosted GitHub checks bind the delivery and the pull request.** The signature covers the exact incoming bytes. A saved repository ID and the provider's current PR number, repository identity and visibility must agree before posting a status or comment, and changes to the head or base during verification require another check. A signed old delivery alone cannot restore an outdated repository name.

- **Paid checkout stays closed when the site cannot confirm it is open.** Pricing and Settings no longer use static payment links or start a checkout for an outdated account; the server rechecks sales before opening a new session. Existing subscribers can still manage or cancel their plan.

- **The local portable replay starts with an isolated environment on Windows and macOS.** The Vite child and standalone launcher share empty Windows environment masks and discard the macOS-injected text-encoding preference before validating the exact environment. Existing deployment restrictions are unchanged.

- **A proven pre-existing test failure need not block the agent's change.** Server verification compares complete Node test assertion failures with the same direct test script on the applied project, before pending edits. Only matching diagnostics on unchanged test machinery may be amber. New, changed and uncertain failures stay red, as do checks the task or a loaded skill requires; unsupported reporters do not spend an extra comparison run. ([#855](https://github.com/Hankaws/aperture/pull/855))
- **Old test failures are recognised in Vitest and Jest projects too.** When the agent's check fails on the server, a test that already failed in exactly the same way is now shown in amber there as well, and costs no extra model call. The same strict rule applies: a plain `vitest run` or `jest` script, a complete report and failures on plain values. Anything else stays red, such as thrown errors, compared objects, console output, skipped or retried tests, coverage, and a run that stops at the first failure. ([#863](https://github.com/Hankaws/aperture/pull/863))

- **A new project open in two tabs is made once in your account.** With a slow connection, a tab in which you typed before the other tab's first save had arrived made the project a second time. The account then had it twice, and the two tabs could go on as two projects, each without what was typed in the other. The tabs now take turns with the first save, and the second goes on with the project the first one made. ([#855](https://github.com/Hankaws/aperture/pull/855))
- **Google sign-in starts authorization only once.** The browser follows the authentication client’s redirect instead of starting the same authorization twice, preventing one navigation from interrupting another. ([#846](https://github.com/Hankaws/aperture/pull/846))
- **Agent Check workflows use read-only access by default.** The setup workflow no longer requests comment write access or keeps checkout credentials in Git. Results remain in Checks and the run summary; legacy trusted-only comments skip forks and never reveal transport error details. Update older installed workflows to use the new defaults. ([#845](https://github.com/Hankaws/aperture/pull/845))
- **A busy computer no longer makes a test script look too slow.** Patterns that pick a project's test files get half a second. When the computer stood still for that long, Aperture refused to run the tests and blamed a plain pattern. It now tries once more first. ([#843](https://github.com/Hankaws/aperture/pull/843))
- **Agent Check setup never reuses an unrelated branch.** It verifies the exact workflow-only change and matching pull request before reusing a setup branch, leaves existing workflow files untouched, and offers manual setup when GitHub cannot confirm the change. ([#842](https://github.com/Hankaws/aperture/pull/842))

## 0.59.0 - 2026-12-31

### Security

- **v0.59.0 was withdrawn before publication.** Its original release merge contains a removed noncommercial fixture. Do not publish, retag, backfill or build distributions from that target. The next planned release is v0.60.0, subject to a separate preflight and approval. ([#850](https://github.com/Hankaws/aperture/pull/850))

### Fixed

- **Check the same pull request again.** The public checker can retry a failed read or refresh the same result, start a new check without keeping the old result, and shows a clearer recorded example without a GitHub request. ([#840](https://github.com/Hankaws/aperture/pull/840))
- **Hosted acceptance explains a refused deletion.** The browser check reports the safe failure category instead of waiting for a navigation that will not happen, and the server records the journal preflight stage without revealing database connection details. ([#839](https://github.com/Hankaws/aperture/pull/839))
- **Protected acceptance recognises Vercel sign-in.** The anonymous protection check accepts the verified Vercel authentication redirect without following it; other redirects and public health pages are refused. ([#837](https://github.com/Hankaws/aperture/pull/837))
- **Composer's Plan button is no longer cut off in a narrow window.** Signed in, in a window up to about 1,000 pixels wide, it ran past the right edge and the model picker shrank to an arrow. The button now takes a line of its own there. ([#819](https://github.com/Hankaws/aperture/pull/819))
- **A waiting change is called what you asked for.** Planned while another change waited, a change got a tab called “Build it.” after the button; it now has the name of the request. When the first of several requests in a tab is rejected, the tab takes the name of one that still waits, in the review strip and on the board. ([#812](https://github.com/Hankaws/aperture/pull/812))
- **Undo says what it takes back.** A change that was planned first was kept as “Build it.” in History, beside Last run and in the command palette. It is now kept under the request it was made for. ([#812](https://github.com/Hankaws/aperture/pull/812))
- **The Agent board opens as the board.** After Compare it came back as the last comparison, also when you had closed it in between. A patch you paste is now called a pasted patch there and in the chat, not “ACP patch”. ([#812](https://github.com/Hankaws/aperture/pull/812))
- **Best of 3 says when attempts made the same change.** Three attempts at a small task often end up the same, and you had to compare them line by line to see it. The card and Compare now say so. ([#814](https://github.com/Hankaws/aperture/pull/814))
- **Background work survives a second tab.** With the project open in two tabs, the new one said that running work had stopped, and starting something there removed what the first one had finished. Each tab now keeps its own runs and shows the others'. ([#815](https://github.com/Hankaws/aperture/pull/815))
- **Work that a closed tab cut off says so in Composer.** It was only on the Agent board, under Done. It now waits above the message box, with Run again. ([#815](https://github.com/Hankaws/aperture/pull/815))
- **The Agent board's title fits on a phone.** It read “Ag…”. ([#815](https://github.com/Hankaws/aperture/pull/815))
- **Background work has buttons for a finger.** On a phone or tablet, the buttons on the Agent board, in Compare and above the message box were as small as 16 pixels high. They are now 44. ([#816](https://github.com/Hankaws/aperture/pull/816))
- **Best of 3 says what is left.** After you opened one attempt, the card still called one of the other two the best. It now says how many are left, and which is best of these. ([#816](https://github.com/Hankaws/aperture/pull/816))
- **A project can be open in two tabs.** Each tab wrote its own picture of the project over the other's, so one click in one took back files, chat and waiting changes made in the other. Now every tab shows what the others do, and changes to different lines of a file come together. If both change the same lines at once, one version stays and the page says which file. ([#820](https://github.com/Hankaws/aperture/pull/820))
- **A second tab is not “another device”.** With an account, typing in one tab and then in the other said the project was saved elsewhere, and stopped saving. ([#820](https://github.com/Hankaws/aperture/pull/820))
- **An old tab no longer brings its project back.** Clicking in a tab with the last project, or closing one that was still empty, put that project in place of the one you had opened since. ([#820](https://github.com/Hankaws/aperture/pull/820))
- **A tool's request is sent once, also from two tabs.** With the project open in two tabs, both offered to confirm what an agent wanted to do through a connected tool, and confirming it in both did it twice. Now the first answer counts, and the other tab shows what came of it. ([#821](https://github.com/Hankaws/aperture/pull/821))
- **A busy test machine no longer fails the checks on long files.** Four tests measured by the clock, so waiting for a free processor counted as slow code. They now count the processor's time, and still fail for code that is slow. ([#821](https://github.com/Hankaws/aperture/pull/821))
- **An answer that a reload cut off says so.** Reload or close the page while Composer works, and the answer stayed empty for good. It now says that the page was reloaded or closed, keeps what had arrived, and offers Retry. ([#822](https://github.com/Hankaws/aperture/pull/822))
- **A second tab shows that Composer is working in the first.** It showed an empty answer, as if nothing was going on, and Clear chat there wiped the answer still being written. ([#822](https://github.com/Hankaws/aperture/pull/822))
- **A button pressed in two tabs counts once.** With a project open in two tabs, pressing Build it in both within a moment started two runs and left two copies of the change, Apply put the change in History twice, and Revert left one of those lines behind. The first press now counts, and the other tab shows what it did. ([#825](https://github.com/Hankaws/aperture/pull/825))
- **A red change is sent back once, however many tabs are open.** Each tab with the project checks a waiting change, and when two of them finished within a moment, both sent it back to the agent by themselves: two runs, on your key, without a press. Send back and Retry also started two when pressed in both tabs. Only the first one starts now. ([#827](https://github.com/Hankaws/aperture/pull/827))
- **"Access denied" at /admin says when your email isn't confirmed.** Staff need a confirmed address, which X and older password accounts don't have, and the page didn't mention it. The README and the live-site guide now also say how to name the site's owners. ([#831](https://github.com/Hankaws/aperture/pull/831))
- **Send back waits for the run in the other tab.** While one tab had the agent fixing a red change, Send back in another tab with the same project started a second run on that change. It now says that Composer is already working on it, and Make it a check does the same. A different change can still be worked on beside it. ([#830](https://github.com/Hankaws/aperture/pull/830))
- **Two tabs with different projects each keep their own.** The browser keeps one open project, the one worked on last. With another project open in a second tab, a single letter typed in the first, or an answer that arrived there, took its place. The second tab then showed the first one's project after a reload, and what was made there without an account, with its chat and undo steps, was gone without a word. What a tab saves over is now kept for the tab that has it open, and a reload gives each tab its own project back. The three newest are kept beside the open one, fewer when the browser is out of room. They go with the rest on Sign out, and secret files are left out of them when a session ends, as with the open project. ([#832](https://github.com/Hankaws/aperture/pull/832))
- **A second tab no longer takes back what was just done in the first.** A browser tells the other tabs of a save a moment later. A tab that saved in that moment wrote what was there before, and the first tab took that for a removal: its last lines went, or a whole run did. Retry with the project open twice asked, and paid for, an answer that then vanished from both tabs. A save now names the ones it builds on, so that a late one is told from a removal. ([#832](https://github.com/Hankaws/aperture/pull/832))
- **An install that hangs no longer holds up a pull request's checks.** On macOS and Windows it is stopped after five minutes and tried once more. It held one run for half an hour before any test had started. ([#813](https://github.com/Hankaws/aperture/pull/813))

### Added

- **A separate protected hosted acceptance environment.** A dedicated branch and environment test a release with its own database, full journaled deletion and backup checks, without changing the existing staging site. ([#835](https://github.com/Hankaws/aperture/pull/835))
- **Staging can use PostgreSQL 18.** A staging workflow can choose major 18 instead of the default 16. Acceptance and backup check that the source, disposable restore target and tools agree, and CI rehearses staging and encrypted recovery on both majors. ([#833](https://github.com/Hankaws/aperture/pull/833))
- **Settings opens your team console and the administration.** Whoever is in a company's team has a Team button beside the Settings heading, and Aperture's staff have an Admin button. Nothing linked to the administration before, and the team console was only linked far down under Plan. Nobody else sees the buttons, and both pages still ask who you are. ([#824](https://github.com/Hankaws/aperture/pull/824))
- **Aperture checks your pull requests.** On Pro and Team, turn it on for a repository in Settings → Plan, private ones too. Each push to a pull request gets a result on GitHub, with a comment when something is wrong, and you can hold back the merge until it passes. Nothing is installed in the repository. Types and the tests themselves are named as not run: those need Agent Check in your own workflow. ([#818](https://github.com/Hankaws/aperture/pull/818))
- **Hand a team over.** The owner of a team can make another member its owner on `/team`. The new owner needs a Team plan of their own, because the owner's plan pays for the seats. ([#804](https://github.com/Hankaws/aperture/pull/804))

### Changed

- **Bot’s Add menu adjusts to the available screen space.** The menu resizes while open, and its button and choices are easier to tap on phones. ([#826](https://github.com/Hankaws/aperture/pull/826))
- **Find the public pull request checker first.** The home page, navigation and site search put Check up front, while keeping the editor one click away. The README links to each way to use Aperture and the Phase 8 examples say when their measurements were recorded. ([#829](https://github.com/Hankaws/aperture/pull/829))
- **A clearer administration console.** Staff get a more compact, responsive overview with usage and billing summaries, keyboard-accessible sections, clear search results and retry controls, older audit entries, and a confirmation before revoking access. ([#828](https://github.com/Hankaws/aperture/pull/828))
- **More room to type in Bot chats.** On short screens you can scroll through draft attachments without pushing the message box and Send button out of reach. ([#823](https://github.com/Hankaws/aperture/pull/823))
- **Tell similar filenames apart in Bot chats.** Long attachment names wrap before and after sending so you can see the version and extension on a phone. ([#817](https://github.com/Hankaws/aperture/pull/817))
- **Pro and Team are on sale again.** `/pricing` shows $12 a month and $29 per seat a month, with Get Pro and Get Team, where checkout is set up. ([#818](https://github.com/Hankaws/aperture/pull/818))
- **Enterprise looks like the other plans.** On `/pricing` it was a wide card below the rest. It now stands beside Hobby, Pro and Team, built the same way. Pro and Team also list some of what they include from the plan before. ([#818](https://github.com/Hankaws/aperture/pull/818))
- **Cancel pending photos in Bot chats.** Your draft and text files stay put, even when you pick photos and notes together. On phones, text files also have a larger remove button. ([#811](https://github.com/Hankaws/aperture/pull/811))

## 0.58.0 - 2026-12-30

### Added

- **Two privacy modes.** Standard sends the model only the smallest relevant snippets. Enterprise is spec-only: before a request leaves for an external model provider, the server withholds project files, snippets, diffs, tool results, attached files and pictures, so 0% of raw company data reaches it. A deployment can lock Enterprise with the `APERTURE_PRIVACY_MODE` setting. The landing page explains both modes, `/pricing` adds an Enterprise tier, and `/privacy` describes them. ([#787](https://github.com/Hankaws/aperture/pull/787))
- **An internal administration console at /admin.** Aperture staff sign in to a company console with least-privilege roles: Owner, Admin, Support, Billing and Analyst. Owners are bootstrapped by the `APERTURE_ADMIN_OWNER_EMAILS` server secret and cannot be changed from the console; admins manage Support, Billing and Analyst only. Every `/api/admin/*` call checks the session, a verified email, the staff role and the permission on the server, role changes need the site's own origin, and each change is written with its entry in an append-only audit log. Signed-out visitors are sent to sign in, and signed-in people without a staff role see only Access denied. ([#783](https://github.com/Hankaws/aperture/pull/783))
- **Agent Check tells a skipped test from test data.** `{ skip: true }` or `{ only: true }` inside a test, or in a row of data, held a change that skipped nothing. It now counts only where a test takes its options. Skips it used to miss are named too, such as `{ skip: "flaky" }`, `{ "skip": true }` and `{ skip: !0 }`, and one under a condition is worth a look. ([#800](https://github.com/Hankaws/aperture/pull/800))
- **Agent Check notices code that asks whether it is being tested.** Code can look for `NODE_ENV === "test"`, `process.env.VITEST` or `typeof jest` and give the tests the answer they expect, while people get another one. A change that adds such a question outside the tests, their helpers and settings files is now worth a look. ([#797](https://github.com/Hankaws/aperture/pull/797))
- **Safety notices a linter told to look away in its settings.** Rules turned off, down to a warning or taken out, and files left out, in the settings of ESLint, Biome or Oxlint are worth a look. A linter switched off or told to leave out every file is red, and so is a lint or typecheck script that now ends with `|| true`. Safety used to say "no checks switched off" to all of these. ([#795](https://github.com/Hankaws/aperture/pull/795))
- **Agent Check notices tests that no longer check anything.** A test that is still there but emptied, commented out, left before its first assertion, or down to `expect(true).toBe(true)` is red, and so are a test turned into `test.fails` and `passWithNoTests` in the runner's settings. A test that still runs the code and asserts nothing, and tests left out through `exclude` or a changed `include`, are worth a look. ([#789](https://github.com/Hankaws/aperture/pull/789))
- **A console for your company's team.** `/team` shows who is in a Team plan's team and what each person may do: the owner gives roles, admins add and remove members, and the new viewer role sees everything and changes nothing. A log lists every change to the name, members, roles and seats. ([#792](https://github.com/Hankaws/aperture/pull/792))

### Changed

- **Cancel pending images in Composer.** Stop preparing photos and keep your draft and any images already ready to send. ([#808](https://github.com/Hankaws/aperture/pull/808))
- **Keep the photos you picked in Composer.** Adding more images while one is loading keeps them in order, and removing a photo during processing no longer brings it back. ([#802](https://github.com/Hankaws/aperture/pull/802))
- **Dismiss Composer suggestions on a phone.** Tap the close button to hide @ mentions or slash commands without losing your draft or cursor position. Keep typing to see matches again. ([#798](https://github.com/Hankaws/aperture/pull/798))
- **Keep highlighted suggestions in view.** Arrow keys scroll through long lists of @ mentions and slash commands while the cursor stays in Composer. ([#796](https://github.com/Hankaws/aperture/pull/796))
- **Choose Composer suggestions with a tap or the keyboard.** Press Enter on a focused @ mention or slash command to insert it. Pressing down alone leaves your draft unchanged. ([#794](https://github.com/Hankaws/aperture/pull/794))
- **Easier image removal on phones.** The close button on each Composer attachment has a larger touch area without taking up more space in the preview row. ([#791](https://github.com/Hankaws/aperture/pull/791))
- **The landing page describes Aperture's checks differently.** Its introduction says the checks do not use an LLM to guess, and that they show exact failures and what still needs human review. ([#784](https://github.com/Hankaws/aperture/pull/784))
- **Enterprise mode sends only what you typed.** Each part of a request says whether it may go, and a part that says nothing stays on the server. Tab, inline edit and reviews are off there, because they send code. `docs/privacy-modes.md` says what that means for your work. ([#790](https://github.com/Hankaws/aperture/pull/790))
- **The privacy page says who can look up an account.** It names what staff see in the administration console, and what the log of roles keeps. Roles there are no longer part of the nightly copy: after a restore the owners named in the server's setting give them again. The log reads a visitor's address the same way as the limits do. ([#786](https://github.com/Hankaws/aperture/pull/786))

### Fixed

- **File history keeps its word after a reload.** The Report of an earlier run came out empty once the page was loaded again, and only 6 of the 8 runs it promises could still be undone. The Report also left nothing out: a change you refused was in it as if it had been made. All three are right now. ([#805](https://github.com/Hankaws/aperture/pull/805))
- **A patch or background job opens the file it changes.** It was added to Composer, but the editor stayed on whatever was open. A long job name that is cut off can be read in full by pointing at it. ([#805](https://github.com/Hankaws/aperture/pull/805))
- **Your bot sees what you do in Composer.** After you applied its change there, its card said only “Composer answered”, as if nothing had been changed. After an Undo it still said “Applied”. It now says applied or discarded wherever you did it, and offers the change again once it is undone. ([#805](https://github.com/Hankaws/aperture/pull/805))
- **The editor's tabs work without a mouse.** A screen reader now says which file is open, in the tabs and in Files. Delete on a tab closes it and goes to the one beside it, and the command palette can pin the open tab. ([#805](https://github.com/Hankaws/aperture/pull/805))
- **Compare always compares two different runs.** Picking the run that was already on the other side of the agent board, or applying one of the two, could leave the same run on both sides. Now the two change places, and the next one takes the free side. Runs asked for in the same words are told apart, by the names the review strip uses. ([#806](https://github.com/Hankaws/aperture/pull/806))
- **A run says how many requests it holds.** What you ask in Edit mode while a change waits joins that change, but the sidebar, the review tabs and the agent board only named the first request, also after its part was rejected. A run is now named by a request whose change is still in it, and says how many more there are. ([#807](https://github.com/Hankaws/aperture/pull/807))
- **The pricing page offers Pro and Team only where they can be bought.** With the sale open, Get Pro and Get Team ended in an error on a copy someone runs themselves, or while checkout is not set up. They now say that the plan is not sold on this site, signed in or not, as Settings already left its upgrade button out. Both plans stay “Coming soon” in this version. The check of the documents now follows the switch that opens and closes the sale. ([#809](https://github.com/Hankaws/aperture/pull/809), [#810](https://github.com/Hankaws/aperture/pull/810))
- **Agent Check counts only real tests as tests.** A change that deleted a test went unnoticed when it also added a line such as `/ok/.test(text)` or `test.setTimeout(…)`, and taking such a line away was reported as a removed test. A function of your own named `fit`, or a call such as `terminal.fit(…)`, was reported as `.only`. Playwright's `test.fixme` now counts as a skip. ([#789](https://github.com/Hankaws/aperture/pull/789))
- **On a phone, Composer no longer hides the end of a change.** While a change waits, Composer lies over the bottom of the code. The last lines of the file could not be scrolled out from under it, and it covered “Explain” and “Fix this” for selected text. Both are clear of it now, a small phone shows more of the change, and a previewed page ends above it ([#785](https://github.com/Hankaws/aperture/pull/785)).

## 0.57.0 - 2026-12-29

### Added

- **Agent Check runs a repository's own verification scripts.** It detects read-only package.json checks such as `golden:check`, `verify` and `check:*`, skips scripts that change files or duplicate existing checks, and reports a failure as red only when it is new compared with the base. ([#771](https://github.com/Hankaws/aperture/pull/771))
- **Signing in from a link inside another app.** Google signs nobody in inside the window that X, Instagram and other apps open links in. The sign-in page says so there, says how to get to your real browser, and copies the link. ([#768](https://github.com/Hankaws/aperture/pull/768))
- **`/api/health` says how full the database is.** A full database still answers, so the page called the site healthy while nobody could sign in or save. It now answers 503 once the limit of the host is as good as reached, and Site watch opens its issue at 80%. ([#769](https://github.com/Hankaws/aperture/pull/769))
- **Tell visitors apart behind another server.** Limits count by a visitor's address, and hosts pass it on in different headers. `/api/health` says which one the site reads, never the address, and `APERTURE_ADDRESS_HEADER` names another. All addresses of one IPv6 line count as one visitor. ([#769](https://github.com/Hankaws/aperture/pull/769))
- **Copy a short comment from /check.** Finished checks have a Copy PR comment button that copies the verdict, a summary, and an Aperture badge linking back to the result. Links to the site now preview with the new Interlocking Ribbon A mark. ([#762](https://github.com/Hankaws/aperture/pull/762))
- **/check counts its funnel.** The server counts, per day in the existing `event_counts` table, pull request links submitted on Check a PR, checks that came back by verdict, checks that failed by reason, and runtime and changed-file ranges. Numbers only: no link, repository, address, account or code. `/api/counts` shows them, with drop-off as submitted less completed and failed. ([#736](https://github.com/Hankaws/aperture/pull/736))
- **A check warns when an edit narrows the values a contract accepts.** When a change drops a value that a list of allowed values, a `z.enum`, a `switch`, a `.includes` check or a union of literal types used to accept, the check shows an amber Contracts row that names the values that are no longer accepted. It is a warning, not a failure. ([#737](https://github.com/Hankaws/aperture/pull/737))
- **The message box grows with the text.** The chat box sizes itself from what you type, up to its old limit. Memory opens beside the chat when the chat is wide enough, not when the window is. ([#715](https://github.com/Hankaws/aperture/pull/715))
- **The chat preview matches the chat.** The window has the bot's name, the lock line, and the same message box. It does not name Grok. ([#715](https://github.com/Hankaws/aperture/pull/715))
- **The chat page shows the chat working.** Signed out, a tab plays that scene once. The scenes are an answer, a pull-request card, the memory column, Composer waiting on Apply, another saved key, speaking into the box, the open file, and a bot that opens a pull request only when the checks are clear. It does not advance on its own. Nothing moves when motion is reduced. ([#715](https://github.com/Hankaws/aperture/pull/715))
- **The hosted site can make a nightly copy.** The copy goes to a private GitHub repository, locked before it leaves, and only the owner's key opens it. Sign-ins and saved model keys stay out. The first copy is made after this version is published and the nightly job is run. ([#714](https://github.com/Hankaws/aperture/pull/714))
- **Phase 7.5 team seats, usage view, and launch checklist.** On the hosted service, a Team account can create a team organization and its owner or admins can add and remove members within the seat count; Settings → Plan shows your plan, server sandbox runs this month, and background jobs running now, with upgrade and billing buttons only when paid plans are on sale. Self-hosted mode is unchanged, and paid sales stay off until the owner completes the launch checklist. ([#699](https://github.com/Hankaws/aperture/pull/699))
- **Phase 7.4 server-side entitlement enforcement.** Hosted deployments (`APERTURE_DEPLOYMENT_MODE=hosted`) now check server-side entitlements before server Node sandbox runs and before background jobs are started, retried, or scheduled, with typed user-safe refusals that fail closed; a hosted pull request check gate is ready for a hosted runner. Self-hosted / open-source mode is unchanged and every MIT open-source capability stays ungated. ([#698](https://github.com/Hankaws/aperture/pull/698))
- **Phase 7.3 Polar checkout and customer portal server functions.** Added rate-limited, fail-closed Polar checkout and customer portal server functions with strict authenticated owner checks, deletion-fence enforcement, duplicate-subscription protection, safe return URL validation, and offline sandbox tests while keeping public sales disabled and legacy Paddle inactive. ([#697](https://github.com/Hankaws/aperture/pull/697))
- **Phase 7.2 Polar webhook route and idempotent delivery receipts.** Added `POST /api/billing/polar/webhook` with fail-closed Polar provider checks, Standard Webhooks signature verification, persistent delivery receipts (`billing_webhook_deliveries`), and atomic account subscription transitions respecting the account deletion fence while keeping public sales disabled and legacy Paddle inactive. ([#691](https://github.com/Hankaws/aperture/pull/691))
- **Phase 7.1 server-side entitlements and Polar webhook foundation.** Added an explicit open-source versus hosted deployment boundary, server-side capability and quota enforcement, and Polar Standard Webhooks verification and subscription normalization while keeping public paid sales disabled and legacy Paddle inactive. ([#688](https://github.com/Hankaws/aperture/pull/688))
- **Product measures are designed, and nothing is collected.** A design covers check detection, false positives, completion, latency and reliability, lists what is never collected, and proposes daily buckets, hiding counts under 10, and 90 days of retention. An offline check fails if collection is on without the owner's approval or if a personal or free-text field appears. Collection stays off until the owner approves. `docs/phase-8-product-measures.md` has the design. ([#708](https://github.com/Hankaws/aperture/pull/708))
- **The docs a newcomer reads are checked against the repository.** A guide says what Aperture does today, what it does not claim (paid plans are not sold), and gives a local demo with commands that were run. CONTRIBUTING lists the checks and rules for a pull request. A check finds a doc link, `npm run` script or `scripts/...` path that does not exist, and a doc that says paid plans are live. `docs/phase-8-adoption-demo-positioning.md` has the guide. ([#707](https://github.com/Hankaws/aperture/pull/707))
- **A release plan can be checked offline before the owner approves anything.** It lists the merge order, the gates before a merge or deploy, the deploy and rollback steps, and the version and publish steps, all written and not carried out. A check reads a readiness record and says what is still missing, and stays blocked without the owner's approval. `docs/phase-8-release-plan.md` has the plan. ([#706](https://github.com/Hankaws/aperture/pull/706))
- **A release candidate can be reviewed against the last release, offline.** It compares the last release tag with a candidate, lists changed migrations, sign-in and security, billing, workflow, package and dependency files, checks that `package.json` and `package-lock.json` agree and that every locked package has an integrity hash, and drafts release notes from the Unreleased part of this file, marked as a draft. It changes no file, version or tag. `docs/phase-8-release-candidate.md` has the record. ([#705](https://github.com/Hankaws/aperture/pull/705))
- **A local load and soak check records how the database limits hold under bursts.** On a disposable database in memory, it sends concurrent rate-limit counts, project and chat saves and reads, background job starts racing for one account's slots, and health reports, then repeats mixed work over several soak rounds. It reports p50, p95 and p99 latency, errors, throughput and memory growth against proposed budgets, and checks that no account passes its rate limit or its job slots. It stays on this computer and contacts nothing. `docs/phase-8-load-soak.md` has the record. ([#704](https://github.com/Hankaws/aperture/pull/704))
- **A health answer can be judged, and there are runbooks for incidents and support.** A probe reads what `/api/health` answers, from a file, from stdin or from one request, and says whether it is fine, a warning or something to look at now: the site down or not healthy, a slow database, a nightly copy older than the proposed recovery point or than three days, or the site closed for a repair or a restore. It exits with an error when something needs looking at now, and it passes on nothing secret. `docs/phase-8-incident-support-runbooks.md` says what to do, and what to ask people who write in. The thresholds are proposals, and no outside monitoring is set up. ([#703](https://github.com/Hankaws/aperture/pull/703))
- **A recovery drill measures how a lost site comes back.** On disposable databases in memory, it makes a nightly copy, puts it back, replays deletions from a separate journal, and checks that the data, the schema and the deletion fences are as they were, and that sign-ins and saved keys stayed out. It records how long each step took, against a proposed recovery point of 30 hours and recovery time of 4 hours, which wait for the owner's approval. `docs/phase-8-recovery-rpo-rto.md` has the record. ([#701](https://github.com/Hankaws/aperture/pull/701))
- **A signed-out visitor's address is no longer stored for public pull request limits.** A check of a public pull request, or a pull request card in a chat, kept `ip:` and the address in the shared rate-limit table for up to half an hour. It now keeps only a keyed hash of the address, which still counts each address apart. The privacy page says so. The deployed site also tells browsers not to send the page address to other sites, and turns off the camera, the microphone and the location, which Aperture does not use. ([#700](https://github.com/Hankaws/aperture/pull/700))
- **An applied change can be sent to GitHub from Composer.** In a project from GitHub, Composer says how many of its files the repository does not have yet. The button beside it opens the dialog that the status bar opens: push them, or open a pull request. ([#687](https://github.com/Hankaws/aperture/pull/687))
- **A server can open more connections to its database.** With a database in another region, people waited in line for the ten connections of one server. `APERTURE_DB_CONNECTIONS` raises the number; `docs/staging.md` says when that helps. ([#694](https://github.com/Hankaws/aperture/pull/694))
- **"Report a problem", where something broke.** It is on the error screen, on a panel that stopped, in the footer and under "How this works" in the editor, and opens a public GitHub issue. The version, the page, your browser and what the screen said are filled in, with keys hidden. You can change them before you submit it. ([#689](https://github.com/Hankaws/aperture/pull/689))
- **The whole site can be closed for a repair.** One switch in the code does it, or `APERTURE_CLOSED=1` where the host has settings. Every page then says so, and nobody can sign in, read or save. What people had open stays in their browser and is saved once the site is back. ([#689](https://github.com/Hankaws/aperture/pull/689))
- **A lost site can come back from last night's copy.** A site can give a copy of its database to a private GitHub repository every night. It leaves the server locked, and only the owner's key opens it. Saved model keys and sign-ins are not in it. `docs/backup.md` says how to set it up, try a copy and put one back, and until then nothing is copied. ([#693](https://github.com/Hankaws/aperture/pull/693))

### Changed

- **A new home page.** A short headline, then Check, Bot and Editor side by side, each with a picture of what it does. Below them are the pull-request checks with their numbers, and how an agent asks for a check. With reduced motion the finished pictures stay still. The footer has columns for Product, Developers and Company. ([#715](https://github.com/Hankaws/aperture/pull/715))
- **Composer menus adapt to resizing.** The Add and Mode menus adjust to the available space when you rotate your phone or resize the panel while a menu is open. ([#788](https://github.com/Hankaws/aperture/pull/788))
- **Larger Composer buttons on phones.** Add, Mode, the model picker and Send are easier to tap on touchscreens. ([#778](https://github.com/Hankaws/aperture/pull/778))
- **A seat in a team gives the Team plan.** Whoever is added to a team has Team for as long as the seat is paid for. A plan you pay for yourself comes first. ([#752](https://github.com/Hankaws/aperture/pull/752))
- **A team has as many seats as its subscription.** Add or remove them in Manage billing, and the team in Settings follows. ([#752](https://github.com/Hankaws/aperture/pull/752))
- **Email addresses stay with those who manage a team.** Its members see each other's names. ([#752](https://github.com/Hankaws/aperture/pull/752))
- **Pro and Team are coming soon.** They are not on sale for now. A subscription that exists goes on, and can be cancelled in Settings → Plan → Manage billing. ([#755](https://github.com/Hankaws/aperture/pull/755))
- **The accessibility audit looks at more.** Every page view on the phone is also measured at 320 pixels, menus have to close when Tab goes on, and each page needs one main part and headings in order. ([#777](https://github.com/Hankaws/aperture/pull/777))
- **Every public page now shares one look.** Pages use the same bar and footer, the same container as the bar (so each title starts under the logo), and one left-aligned hero: the same small label and the same title size on phones and laptops. /pricing, /check and the agent scoreboard are no longer centered, /docs leads with deterministic checks for an agent's pull request, and /login is a split layout: the sign-in card with the Ribbon A mark beside a preview of what signing in unlocks, which follows where you were heading (/bot or /app), plus a link to /check, which needs no account. ([#780](https://github.com/Hankaws/aperture/pull/780))
- **The linter is on a supported version.** ESLint 9 no longer gets updates, so the project's own code is checked with ESLint 10. Every rule from before still applies, and three new ones find values that nobody reads and errors that lose their cause. The app behaves the same. ([#757](https://github.com/Hankaws/aperture/pull/757))
- **Google sign-in always shows the account chooser.** Direct Google sign-in lets returning users pick or switch their Google account each time they sign in. ([#776](https://github.com/Hankaws/aperture/pull/776))
- **Confirm text without sending early.** Composer leaves Enter and arrow keys to your input method while you choose a character or word. ([#775](https://github.com/Hankaws/aperture/pull/775))
- **Undo stays clear of Composer.** After you remove a rule, the Undo message appears at the top so you can still switch modes. ([#767](https://github.com/Hankaws/aperture/pull/767))
- **Ctrl+P finds the file or the command you type.** The best match comes first, a file's name before its folders, and only commands that have the typed words are listed. `store.ts:12` goes to the same file. ([#768](https://github.com/Hankaws/aperture/pull/768))
- **The privacy page says who signs people in.** Signing in with Google or X goes through Grok's sign-in service, or straight to Google where the site is connected to it. ([#769](https://github.com/Hankaws/aperture/pull/769))
- **A clearer GitHub Marketplace listing for Aperture Agent Check.** The README starts with setup and an example pull request result, and the Action uses the current headline. ([#773](https://github.com/Hankaws/aperture/pull/773))
- **Aperture Agent Check on npm moves to 1.2.1.** The package version goes from 1.2.0 to 1.2.1, so the `agent-check-v1.2.1` tag publishes it. It includes the `typescript.cjs` packaging fix for TypeScript 6 and 7 and stops false ContractDiff warnings when values move to another list or Set ([#763](https://github.com/Hankaws/aperture/pull/763)).
- **Less work while typing in large projects.** Editing an existing file keeps the sorted file list and reads only the lines shown in the minimap. ([#765](https://github.com/Hankaws/aperture/pull/765))
- **Direct Google sign-in takes precedence when fully configured.** The Google button signs people in with Google directly even when the Grok broker is set up, while X still signs in through the broker. Without a complete direct Google configuration, the broker keeps signing people in as before. ([#766](https://github.com/Hankaws/aperture/pull/766))
- **Faster review of proposed edits.** The editor reuses the file comparison to show warnings on added lines. ([#764](https://github.com/Hankaws/aperture/pull/764))
- **Smoother editor scrolling.** The minimap moves its viewport indicator without rebuilding every line and diagnostic on each scroll. ([#744](https://github.com/Hankaws/aperture/pull/744))
- **The Editor card on the home page matches its description.** Composer sits below the code at every screen size, and the description is shorter. ([#761](https://github.com/Hankaws/aperture/pull/761))
- **Updated the Aperture logo to the Interlocking Ribbon A mark.** Replaced the browser favicon (`public/favicon.svg`) and the inline `ApertureMark` icon (`src/components/ide/logo.tsx`) with the new three-blade monogram. ([#760](https://github.com/Hankaws/aperture/pull/760))
- **The About page has a refreshed founder portrait.** The `/about` page shows a cleaner, brighter portrait of Witchayut Samnakhon. ([#748](https://github.com/Hankaws/aperture/pull/748))
- **The home page has smoother motion, and a new About page introduces its founder.** Card demos loop forward on lightweight timers, the hero has a subtle glow, the main button has a hover sheen, and previews shift slightly as you scroll; reduced motion keeps them still. The footer links to the new `/about` page. ([#745](https://github.com/Hankaws/aperture/pull/745))
- **Faster workspace search.** Plain text searches skip files without a match before splitting them into lines. ([#742](https://github.com/Hankaws/aperture/pull/742))
- **Aperture Agent Check on npm moves to 1.2.0.** The package version goes from 1.1.0 to 1.2.0, so the `agent-check-v1.2.0` tag publishes it. It includes the contract-diff warning for narrowed accepted values ([#737](https://github.com/Hankaws/aperture/pull/737)) and respects package tsconfig include/exclude scope ([#738](https://github.com/Hankaws/aperture/pull/738)).
- **A lighter start for empty workspaces.** Composer waits to download CodeMirror until you open the code editor. ([#743](https://github.com/Hankaws/aperture/pull/743))
- **The home page card previews play again after a pause.** The Plan, Checks, Editor, and How it works pictures replay their demo, holding the finished picture for about three and a half seconds before easing back and starting again. They wait while off screen or in a hidden tab. The agent pictures now wait the same way and hold a little longer. The cards themselves and the count-up numbers still play once, and reduced motion keeps every finished picture still. ([#735](https://github.com/Hankaws/aperture/pull/735))
- **The home page shares one card layout, moves as you scroll, and shows the open-source badge in the footer.** The headline reads “Your AI agent writes it. Aperture catches it before you merge.”, Check, Bot, and Editor sit in one three-column row on desktop, the Plan, Checks, Editor, and How it works sections use the same rounded card shell, the pull-request check numbers count up when you scroll to them, and the footer links to `Hankaws/aperture` with its MIT license and star count. Reduced motion skips every animation. ([#733](https://github.com/Hankaws/aperture/pull/733))
- **Composer on phones.** Suggested tasks appear before the first-run guide, with larger buttons and a shorter explanation of how to review edits. ([#729](https://github.com/Hankaws/aperture/pull/729))
- The Agent prepares each enabled project memory once per task, reducing time spent redacting and formatting notes. ([#723](https://github.com/Hankaws/aperture/pull/723))
- **Opening the editor.** The empty workspace waits to download the code pane until you open a project or try the demo. ([#730](https://github.com/Hankaws/aperture/pull/730))
- **Scheduled runs make fewer database calls.** Aperture checks for existing jobs across a batch of schedules and skips two extra requests for each idle schedule. ([#717](https://github.com/Hankaws/aperture/pull/717))
- **Checkout for Pro and Team on the hosted site goes through Polar.** When the plans are on sale, Pro is $12 a month. Team is $29 per seat a month, and an org starts at two seats. Get Pro and Get Team open a Polar checkout for the signed-in account, and Manage billing opens Polar. A self-hosted copy still does not sell plans, and the founding discounts stay off. ([#781](https://github.com/Hankaws/aperture/pull/781))
- **Paddle is gone.** Checkout, the billing page, and account deletion use Polar only. An account with a subscription cannot be deleted until Polar confirms the subscription is cancelled. ([#715](https://github.com/Hankaws/aperture/pull/715))
- **While the plans are on sale, the pricing page says what the first bill is.** Team shows that it starts at 2 seats, so the first bill is $58 before VAT. The buttons say they are opening checkout, not that the plan has already changed. ([#781](https://github.com/Hankaws/aperture/pull/781))
- **The first screen and Settings are shorter.** The home page no longer repeats the same explanation four times before the demo. Settings → Plan no longer shows the pricing cards again, and its tabs scroll instead of squeezing on a phone. ([#715](https://github.com/Hankaws/aperture/pull/715))
- **The privacy page says what Polar would receive.** Pro and Team are still not on sale. When they are, Polar gets the email, the plan, and the payment details, and Aperture does not get the card number. A refund of a first payment is asked of Polar within 14 days. ([#715](https://github.com/Hankaws/aperture/pull/715))
- **Pause the homepage demo.** Choose a step to read its result at your own pace, then resume. The demo pauses automatically when it leaves the screen or you switch tabs. ([#713](https://github.com/Hankaws/aperture/pull/713))
- **Public pages download less JavaScript before they are interactive.** The toast library loads after first paint, the sample project's files are no longer part of the shared entry script, the home page ships only the benchmark summary, and Check, Docs, Proof, the scoreboard and Bot load the signed-in sidebar only for someone who is signed in. ([#712](https://github.com/Hankaws/aperture/pull/712))
- **Upgraded core framework and build tooling dependencies.** Bumped `vite` (`8.4.6`), `rolldown` (`1.6.0`), `@tanstack/react-start` (`1.170.3`), `@tanstack/react-router` (`1.172.1`), `react` / `react-dom` (`19.3.1`), `tailwindcss` / `@tailwindcss/vite` (`4.3.5`), `@electric-sql/pglite` (`0.5.17`), and `@codemirror/*` packages to their latest compatible minor/patch releases, and dropped the superseded `@tanstack/start-server-core` override. Preview servers pass Vite 8.4's `--bypass-lock`, so the checks that serve one build twice at once (two servers on PostgreSQL, and a site without its database beside one closed for a repair) still start. The `undici` and `zod` ranges now start at the patched versions already locked (`^7.30.2`, `^4.6.7`). ([#711](https://github.com/Hankaws/aperture/pull/711))
- **Removed 32 unused npm packages and five unreferenced UI components.** Dropped unused Radix, Recharts, TanStack Query/Table, form/date picker, and template leftovers from `package.json`, along with dead components (`badge.tsx`, `diff-bar.tsx`, `diff-card.tsx`, `apply-gate.tsx`, `product-mock.tsx`), trimming the install footprint and lockfile. ([#710](https://github.com/Hankaws/aperture/pull/710))
- **Disconnecting GitHub ends its token on GitHub too.** That goes for a token from **Connect with GitHub**, also when you connect again or delete your account. A token you made yourself and pasted is yours to delete: Aperture now says that it still works, with a link to the page on GitHub. ([#684](https://github.com/Hankaws/aperture/pull/684))
- **The first model key you save is used at once.** A key for GPT, Claude, Gemini or DeepSeek waited until you had picked that model as well, and Composer kept to recordings or asked for a Grok key. If the model you have can answer, it stays. Settings link to the page where each provider makes keys, and the list of models ends in "Add a model key…". ([#687](https://github.com/Hankaws/aperture/pull/687))
- **A request with nothing open starts a project.** It used to run on the files of the sample project, which nobody could see. If it writes a page, the preview opens with it. ([#687](https://github.com/Hankaws/aperture/pull/687))
- **Review and a plan's workers use the model you picked.** Both asked for Grok, so with any other key they could not start, and said "Need 2 turns for these workers". Until you choose a crew, your model does it. "Show crew" opens the list to choose from, and a run that cannot start says what is missing. ([#687](https://github.com/Hankaws/aperture/pull/687))
- **The editor's checks have the last word on a change.** Each reply on aperturesais.grok.me ended in "Not checked", also when the checks had run in your browser and passed. That line is gone where the server runs no tests, and what your checks found stays with the change you applied. ([#687](https://github.com/Hankaws/aperture/pull/687))
- **The recorded demo answers only what was recorded.** Another request got the last recording again, a bug you had fixed was still listed, and in a project of your own it spoke of the sample's bugs. Now it says what it knows and how to get a real model: sign in and save a key. ([#687](https://github.com/Hankaws/aperture/pull/687))
- **`/api/health` notices more.** It says since when the database is in use, so an empty new one cannot pass for the old one, and whether the server's key still opens what was saved last. The check of the live site reads both, opens the front page and one of its scripts, and prints how long the database takes. ([#689](https://github.com/Hankaws/aperture/pull/689))
- **The terms say to keep a copy of what matters to you.** Work saved on the hosted site can be lost. ([#689](https://github.com/Hankaws/aperture/pull/689))

### Fixed

- **The microphone button in a bot's chat works again.** A header that turns off what the site does not use had turned off the microphone too, so the button only said that it is blocked. This site's own pages may ask for it again, and your browser still asks you first. ([#746](https://github.com/Hankaws/aperture/pull/746))
- **A subscription belongs to the account that started its checkout.** Polar keeps its customers by email address, so a second account of the same person could pay and stay on Hobby. The payment now counts for the account it was made for. ([#751](https://github.com/Hankaws/aperture/pull/751))
- **A plan no longer hangs on one message from Polar.** When the message about a payment or a renewal gets lost, Settings asks Polar itself, and so does a new checkout, before anyone pays a second time. After paying, Polar leads back to Settings, which shows the new plan without a reload. ([#751](https://github.com/Hankaws/aperture/pull/751))
- **Manage billing stays open while sales are off.** A subscriber can always cancel. ([#751](https://github.com/Hankaws/aperture/pull/751))
- **The Contracts check reads any file in a moment.** One very long line, such as data kept in a script, or many lists changed at once held it up for seconds or longer. A `switch` inside another one keeps its own cases now, and the row names five dropped values at most. ([#753](https://github.com/Hankaws/aperture/pull/753))
- **An open menu no longer covers what comes after it.** The site's search, the phone's Menu, the account menu, both menus of Composer and the bots' menus close when Tab goes on, and Escape gives the focus back to their button. ([#777](https://github.com/Hankaws/aperture/pull/777))
- **Every page fits a phone 320 pixels wide.** The home page, /proof, /scoreboard and the bar of someone signed in scrolled sideways. ([#777](https://github.com/Hankaws/aperture/pull/777))
- **A screen reader finds its way better.** The editor's dividers, the settings' tabs and the links between the legal pages have names, the Bots page has one main part, and links in running text are underlined. ([#777](https://github.com/Hankaws/aperture/pull/777))
- **Search in files shows the match.** A long start of a line is cut, so the match stays in view in a narrow panel, and the rows are easier to tap. ([#777](https://github.com/Hankaws/aperture/pull/777))
- **A usage bar at 0 looks empty.** The browser's own bar looked full. ([#777](https://github.com/Hankaws/aperture/pull/777))
- **The changelog page shows bold words that hold code as they are meant.** It showed the stars and backticks. ([#777](https://github.com/Hankaws/aperture/pull/777))
- **What you type in a file goes along when the agent moves it.** You could type in a file while the agent's move of it waited for Apply. Apply then stopped, and you could either lose what you typed or have the file in both places. Now the file moves with your text in it, and Undo brings it back. Where you and the agent changed the same line, you choose once. ([#758](https://github.com/Hankaws/aperture/pull/758))
- **The agent can move or remove a file that holds a password or key.** Apply stopped and said that the file had changed while its removal waited, when nobody had touched it. ([#758](https://github.com/Hankaws/aperture/pull/758))
- **What you ask the agent to take back is gone.** When a change waited for Apply and you asked the agent to remove or rename a new file in it, Apply still made that file, under both names after a rename. A file that was moved twice ended up in two places. Now the reply says what was taken back, and Apply no longer writes it. Asking for a line as it was leaves no empty change either. ([#782](https://github.com/Hankaws/aperture/pull/782))
- **Social links show the current preview image.** The Open Graph and X preview tags use a new versioned image URL, so LinkedIn and X fetch the Ribbon A card instead of reusing the old thumbnail. ([#774](https://github.com/Hankaws/aperture/pull/774))
- **A tap on Menu or Dark is not lost while the page loads.** On a slow connection it did nothing. It is done now as soon as the button works. ([#759](https://github.com/Hankaws/aperture/pull/759))
- **The first page can be read before its scripts are there.** On a slow phone the headline and the cards came seconds after the page. They are there with the first paint now, with the same motion, and the tails of g, p and y are no longer cut off. ([#759](https://github.com/Hankaws/aperture/pull/759))
- **A link pasted into Check a pull request stays.** Pasted while the page was still loading, it vanished again. The form and its examples work from the start, Back leaves a form that can be sent again, and a check's link is read once instead of two or three times. ([#759](https://github.com/Hankaws/aperture/pull/759))
- **The Bots page opens at its top.** It scrolled itself down to the example chat. ([#759](https://github.com/Hankaws/aperture/pull/759))
- **The editor says that it is opening** while a slow connection still loads it. ([#759](https://github.com/Hankaws/aperture/pull/759))
- **Ctrl+K keeps what you typed when nothing can answer.** It says what is missing, such as a key, before you send anything. ([#768](https://github.com/Hankaws/aperture/pull/768))
- **A script that moves can still be run.** The bot, and a pull request from the editor, kept its text but not that it may be run. ([#768](https://github.com/Hankaws/aperture/pull/768))
- **A change the bot did not push is shown whole.** It ended early when a file in it had a code block of its own, as a README has. ([#768](https://github.com/Hankaws/aperture/pull/768))
- **The status bar says how many files you edited.** It said "1 unsaved" beside "Saved". The first steps no longer ask for a key you have already added. ([#768](https://github.com/Hankaws/aperture/pull/768))
- **A check that did not load no longer runs for ever.** On a weak connection, or in a tab from before a new version went live, the type check and the tests stayed on "running" and Apply never unlocked. They are asked for again now. If they still do not come, the strip says so and loads the page again, with the change still staged. ([#768](https://github.com/Hankaws/aperture/pull/768))
- **A request that fails says what to do.** Without a connection, with a host's error page in between, or once the sign-in had ended, messages read "Failed to fetch", a page of HTML, or "Unauthorized". ([#768](https://github.com/Hankaws/aperture/pull/768))
- **Opening another project says what goes, and saves first.** The question before a folder, a repository or the demo takes the place of the open project first saves what was typed last. Then it says whether the project stays in your account, or that your changes are only in this browser or not saved, with a button to download them. ([#768](https://github.com/Hankaws/aperture/pull/768))
- **"Saved" is said once the project is saved.** The status bar says "Saving…" until then, Ctrl+S saves at once, and somebody who types without a pause is saved every 20 seconds. ([#768](https://github.com/Hankaws/aperture/pull/768))
- **Comments on GitHub show types and file names in full.** `Promise<string>` lost its `<string>` and `src/__tests__/cart.ts` its underscores, in Agent Check's comment, the bot's replies, the comments copied from /check, and what the editor sends with a pull request. `@ts-expect-error` no longer links to whoever has that name. ([#768](https://github.com/Hankaws/aperture/pull/768))
- **A file named with @ is read, whatever its name.** At the end of a sentence, with brackets, a `$` or a space in it, or with Thai or Chinese text right behind it, it attached nothing. ([#768](https://github.com/Hankaws/aperture/pull/768))
- **The demo asks before it replaces your project.** Opening it from Ctrl+P replaced the open project at once. ([#768](https://github.com/Hankaws/aperture/pull/768))
- **Long streamed replies are read faster.** When a model sends one line in many small pieces, Aperture gathers the bytes and decodes them together instead of decoding every piece. ([#770](https://github.com/Hankaws/aperture/pull/770))
- **The packaged Agent Check no longer crashes on TypeScript 6 and 7 projects.** Its bundled TypeScript 6 compiler now loads as CommonJS and keeps checking types and parsing. ([#763](https://github.com/Hankaws/aperture/pull/763))
- **Moving values to another list or Set is no longer a Contracts warning.** Values that are really removed still give a warning. ([#763](https://github.com/Hankaws/aperture/pull/763))
- **Agent Check cleans up after itself on Node 24.** When the tests failed, it ran them on the base too, in a copy of its own, and on Node 24 that copy stayed listed in `git worktree list`. The project's files and packages were never touched. ([#754](https://github.com/Hankaws/aperture/pull/754))
- **Installing with another Node than we support gives a warning.** Aperture needs Node 22, from 22.13 on, because its packages do. The README said 22.6. ([#754](https://github.com/Hankaws/aperture/pull/754))
- **A tab stays usable when the site goes back to an older version.** A tab opened on a version since the TanStack update of 26 December, which is in no release yet, took every reply of 0.56.1 for an error. It said that the project could not be saved or loaded, and in some cases what was typed was not saved until the page was reloaded. The page now reads those replies, and the check that goes to the new version and back fails on any such message. ([#749](https://github.com/Hankaws/aperture/pull/749))
- **The homepage sections keep their text readable while they move in.** On the demo, `/pricing` shows the homepage, and in the light theme its scroll-in sections and looping preview cards faded their text in from transparent, which dropped "Your key", "Plan" and "It shows a plan. Then it waits." to about 1.3:1 while the fade ran. They now slide in at full opacity, and the Plan card's title bar tints less while it plays, so its title stays over 4.5:1 in every theme. ([#740](https://github.com/Hankaws/aperture/pull/740))
- **macOS checks in CI.** The macOS job runs on GitHub's Intel macOS runners, so it starts instead of waiting about 15 minutes for an arm64 runner and being cancelled. ([#739](https://github.com/Hankaws/aperture/pull/739))
- **Agent Check no longer reports type errors in files a package's `tsconfig.json` leaves out.** When a package's `tsconfig.json` `include` or `exclude` keeps a changed file out of its type check, as with a script outside `include`, the Types check now skips that file instead of showing an error that the package's own `tsc` would not report. ([#738](https://github.com/Hankaws/aperture/pull/738))
- **Tax-inclusive checkout.** Team now accepts a $58 monthly quote when the price includes tax and the net amount plus tax matches the total. The two-seat minimum still applies. ([#732](https://github.com/Hankaws/aperture/pull/732))
- **Team checkout.** Aperture checks that two seats have a $58 monthly list price and rejects a checkout link with a lower seat minimum or mismatched terms. ([#732](https://github.com/Hankaws/aperture/pull/732))
- **Interrupted Agent replies.** Resuming an answer skips repeated opening text in the live view, ignores late updates, and checks the remaining time before contacting the model again. ([#728](https://github.com/Hankaws/aperture/pull/728))
- **Agent backup model.** Stopping during model selection cancels setup. If setup leaves too little time for a reply, the Agent skips the backup request. ([#727](https://github.com/Hankaws/aperture/pull/727))
- **Composer fits a phone.** The workers card scrolls on its own, so the thread and the box keep their place. The job line wraps instead of drawing on the model names. ([#726](https://github.com/Hankaws/aperture/pull/726))
- **A model that stops mid-answer is asked to continue once.** The text already shown stays. The same model goes on from it and is not asked again if that also stops. A failure that would switch models still ends the turn. ([#725](https://github.com/Hankaws/aperture/pull/725))
- The Agent ignores late text from finished attempts and avoids replaying a reply after streaming has begun. ([#724](https://github.com/Hankaws/aperture/pull/724))
- **Stop in Agent and Bot.** Late model replies no longer restart a stopped turn. Stopping a repository chat during a lookup prevents the next lookup and model call. ([#721](https://github.com/Hankaws/aperture/pull/721))
- **Google and X login behind a proxy.** Aperture now recognizes the hosted callback when the proxy forwards it to an internal HTTP address. ([#720](https://github.com/Hankaws/aperture/pull/720))
- **Project memory.** The Agent recognizes relative and Windows file paths in notes and avoids giving backup files the same priority as the requested file. ([#722](https://github.com/Hankaws/aperture/pull/722))
- **Google and X sign-in on aperturesais.grok.me** uses the original `/api/auth/oauth2/callback/` addresses. Other deployments using the broker should register `/api/auth/callback/grok-google` and `/api/auth/callback/grok-x`. ([#719](https://github.com/Hankaws/aperture/pull/719))
- **An update can install on top of the previous one.** Vite, TanStack Start and React stay on the new versions. A second copy of one small library stays installed, because taking it away makes `npm install` crash when the old install is still there. ([#713](https://github.com/Hankaws/aperture/pull/713))
- **A moment without the server no longer takes the model menu away.** The editor asked for your account once and gave up if no answer came. The model menu, background jobs, outside agents, History and Import patch were then missing until you reloaded the page, and Settings could not show your plan or keys. Now the page keeps the account it last read and asks again by itself. Opening a project also asks at most twice; it was up to eight times. ([#678](https://github.com/Hankaws/aperture/pull/678))
- **A change isn't called safe while you still have to choose.** When you had typed in the same lines as a waiting change, the check bar already said "Safe to apply" in green, but the checks had only run with the change's lines, not with yours. It now says "Choose which lines to keep", and that yours were not checked yet. ([#678](https://github.com/Hankaws/aperture/pull/678))
- **A message sent right after opening the editor is not lost.** Until your account had been read, Enter did nothing, without a word. Now the message waits for it and goes out. If the account cannot be read, Composer says so and tries again with your next send. ([#687](https://github.com/Hankaws/aperture/pull/687))
- **Composer keeps to the end of the thread** when the verdict or the line of an applied change comes in, and on a phone when you go back to it. ([#687](https://github.com/Hankaws/aperture/pull/687))
- **Small things of a first visit.** "GitHub off" went away only when you left the window and came back. "Your Grok key" was shown to people without a key. The line under the box named files with nothing open. On a phone the number of a pull request was drawn over the plan's count. ([#687](https://github.com/Hankaws/aperture/pull/687))
- **Many scheduled tasks due at one time start sooner.** Each call of the timer took ten schedules, so of 200 tasks set for nine o'clock the last began about twenty minutes late. Now a call starts up to fifty. ([#694](https://github.com/Hankaws/aperture/pull/694))
- **A published site without its database says so.** When the host left it out, Aperture went on with an empty one in the server's memory. The editor said "Saved", and all of it was gone with the server. Now nothing is saved there, your work stays in the browser, and `/api/health` says what to do. ([#689](https://github.com/Hankaws/aperture/pull/689))
- **A sign-in that cannot start says why.** "Continue with Google" and "Continue with X" did nothing at all when Aperture was busy or did not answer. ([#689](https://github.com/Hankaws/aperture/pull/689))
- **Signing in again brings back what this browser kept.** After your session ran out, the project came back from your account, but the Composer conversation and edits that were not saved yet were gone. Now all of it returns, and the editor says so when you were signed out. What you make in the meantime stays when the page loads again, and becomes a project of its own in your account. ([#695](https://github.com/Hankaws/aperture/pull/695))
- **Open tabs follow when you sign in or out.** Do either in one tab, and the others load again, as does a page you go back to. ([#695](https://github.com/Hankaws/aperture/pull/695))
- **A check's link opens for everyone who has it.** Every visit counted as a new check, and one address could have six a minute. When many people opened the same link at once, most of them read "Too many pull request checks". Now they share one result, and GitHub is read once for it. ([#696](https://github.com/Hankaws/aperture/pull/696))
- **Many people can sign in at the same moment.** A sign-in with Google or X was held to the limit that is meant for guessing passwords, three within ten seconds from one address. The fourth person in an office read "Too many requests". A password keeps that limit. ([#696](https://github.com/Hankaws/aperture/pull/696))
- **The editor asks for less while a job runs on the server.** Every two seconds it got the project's whole list of jobs again, with each reply and change, up to 2 MB. Now it gets only what is new, about 4 KB. ([#696](https://github.com/Hankaws/aperture/pull/696))
- **A link you click before the page has loaded takes you there.** On a slow connection, Firefox and Safari could lose a click at the wrong moment: the page loaded itself again, and you stayed where you were. Now it stays on the screen until the next one comes. ([#702](https://github.com/Hankaws/aperture/pull/702))
- **An iPhone no longer zooms in when you tap a field.** It does that where the text is under 16px, and the page stays that large. Every field has text of that size there now, except the code editor. Composer's box over the Preview shows its hint in full on a phone. ([#702](https://github.com/Hankaws/aperture/pull/702))
- **Tab stays in a dialog in Safari as well.** Safari's own Tab passes over buttons and links unless a setting is on, and so went on behind the dialog. ([#702](https://github.com/Hankaws/aperture/pull/702))
- **Valid code with nested default values is not called broken.** The editor and the checks reported a parse error on a parameter such as `[a = 1, { b = 2 }] = []`. A quote left open is now reported on its own line, not on the one after it. The parser behind both is updated, and so are the packages that talk to PostgreSQL and to other sites. A live check of all packages found no known vulnerability. ([#747](https://github.com/Hankaws/aperture/pull/747))

## 0.56.1 - 2026-12-25

### Added

- **Isolated Polar sandbox checks and duplicate delivery detection.** Check Polar sandbox checkout prices and preview subscription access locally; optional storage remembers signed deliveries across restarts so duplicates are recognized without another subscription lookup. Public sales stay disabled. ([#661](https://github.com/Hankaws/aperture/pull/661))
- **Your own model on aperturesais.grok.me.** The live site answered everybody from recordings, also people who had saved a key. Sign in, save a key or an endpoint in Settings and pick that model, and Composer, inline edits, background jobs and Tab use it there; your provider bills you. Without a key it stays the free recorded demo, and the editor says which of the two you have. ([#671](https://github.com/Hankaws/aperture/pull/671))
- **A pull request link in chat becomes a card.** It shows the title, whether it is open, closed or merged, the repository, the author, and the lines added and removed. A link inside a code block stays text. ([#666](https://github.com/Hankaws/aperture/pull/666))
- **When your model cannot answer, the bot's chat offers another one.** If yours is busy, down or out of credit, a button names the next model you saved a key for. Press it, and that one gets the same question, this once, and the answer says who wrote it. Nothing goes there before you press. After a wrong key the chat offers nobody else, and a model that cannot see pictures is not offered for one. ([#677](https://github.com/Hankaws/aperture/pull/677))
- **A reply can be read aloud.** Read aloud is under the answer, and Stop reading while it is being read. Selecting text in the chat offers Add to chat, which quotes it in the box. ([#666](https://github.com/Hankaws/aperture/pull/666))
- **A look-over that starts again within fifteen minutes continues from the last one.** It is told what it just posted, and not to start over. On a thread, if someone has already answered after the ask, the bot stays quiet. ([#666](https://github.com/Hankaws/aperture/pull/666))
- **A design change says how the control behaves, and new motion keeps a still path.** Before it draws, the agent names the resting view, the input, what commits, what cancels, and where focus lands, and it keeps this project's type and color. Motion added with no `prefers-reduced-motion` is marked. The mark does not hold Apply. ([#635](https://github.com/Hankaws/aperture/pull/635))
- **Suggestions arrive one after another, and a new link pulses once.** The empty Composer's actions and suggestions rise in, and stay tappable the whole time. A model key or an MCP server that just connected pulses a ring twice, then rests. Reduced motion leaves them still. ([#639](https://github.com/Hankaws/aperture/pull/639))
- **The thread steps back while a menu is open.** The message list blurs and dims, and focus stays in the menu. Arrow keys move through it. Escape or a choice puts focus back on the button that opened it. A new message rises in once. Under the box, the model, GitHub and tools sit still, and pulse once when one of them connects. ([#639](https://github.com/Hankaws/aperture/pull/639))
- **Google registration for your own deployment.** Self-hosted deployments can opt into Google registration with their own OAuth credentials. Existing broker sign-in takes precedence. ([#625](https://github.com/Hankaws/aperture/pull/625))
- **An outside agent is told which code you selected, and your rules for every project.** "Fix this" used to mean nothing to it: it got your files, but not the lines you meant. The line under the box now says all that goes to the agent. Rules you gave once, such as "Always write tests", are listed there too, for every agent, and you can remove them. ([#648](https://github.com/Hankaws/aperture/pull/648))
- **One command shows the demo, on Linux, macOS and Windows.** `npm run demo` needs no key and no account, and only your own computer can open it. ([#648](https://github.com/Hankaws/aperture/pull/648))
- **Every run says what it used and cost.** One line under the reply, and on a background job, gives the model, the tokens, an estimate of the cost, retries and the time. Open it for each model's own figures. They are the numbers the provider reported, they are there for a run that failed or was stopped too, and what was not reported is said to be missing. A project's daily token limit now counts the same numbers instead of an estimate. ([#640](https://github.com/Hankaws/aperture/pull/640))
- **Runs get the project notes their task needs, and a project can keep more of them.** You can now keep 100 notes instead of 24, and have more of them on than fit into one run. Each run then gets the ones closest to its task: by the words they share and the files they name. "Build it" counts what you asked before it. The preview in Composer shows the same choice. ([#618](https://github.com/Hankaws/aperture/pull/618))
- **A project can have a second model for when the first cannot answer.** It is off until you pick one, for each project, under Settings → Agents. When your model is busy, down or out of credit, the second one goes on with the same run. Your code then goes to that provider too, so the reply says that it happened and why. Both count toward your limits. ([#615](https://github.com/Hankaws/aperture/pull/615))
- **A background job survives a server restart.** It used to hang for 15 minutes and fail, and Retry paid for all of it again. Now another server notices within about a minute and goes on after the last finished step, under the project's current permissions and budget. Retry on a failed job goes on from there too, and the board says after how many steps. Jobs run by an outside agent are not continued by themselves: Aperture cannot see what the agent already did. ([#613](https://github.com/Hankaws/aperture/pull/613))
- **You hear about it when the live site is down.** Until now the only check ran once a day, and a site that could not be reached was no failure to it. A new one opens a GitHub issue when the site or its database does not answer, and closes it when they do. It asks to run every half hour, but GitHub can start it hours late, so it is no fast alarm. A guide, `docs/live-site.md`, says what to look at, how to go back a version, and what Grok's hosting cannot do. ([#663](https://github.com/Hankaws/aperture/pull/663))
- **Meeting the bot starts as a dot.** On the chat gate and the bot gate, a glowing dot springs up and Aperture's own face takes its place. The title, the sentence and Sign in follow, and Sign in can be pressed the whole time. Above the face, four things the bot can do take turns. Reduced motion shows the face and one line, still. ([#660](https://github.com/Hankaws/aperture/pull/660))
- **You can delete one saved project.** Settings, under Plan, lists the projects your account keeps and the room each one takes. Until now only deleting the whole account removed a project. ([#683](https://github.com/Hankaws/aperture/pull/683))

### Changed

- **Keys and passwords are hidden in more places, and more kinds of them.** The rules your files go through now also hold for what you select, type or attach, for the bots' chats, and for the thread and the diff Aperture Bot reads. They know the keys of more services, passwords of several words and those in an address. Tab waits while you type a password, and a file of secrets you attach is kept back with a line that says so. Files such as `.dev.vars`, `.pgpass` and `.aws/credentials` stay on your device, as `.env` does. ([#681](https://github.com/Hankaws/aperture/pull/681))
- **The privacy page says what a bot's chat sends.** It also has a send on the demo without an account, and the script Grok adds to every page. ([#681](https://github.com/Hankaws/aperture/pull/681))
- **The agent hears where your cursor is, and what the line says once.** The line was in every request twice: with the selection, which is cleaned as your files are, and with what you just did. Now only the selection has it. In a file that holds secrets, such as `.env`, only the place goes along, an inline edit says so, and Tab asks for nothing. ([#680](https://github.com/Hankaws/aperture/pull/680))
- **Merging a pull request from the editor takes the commits your project has.** If more were pushed to it since, Aperture says so and leaves the merge to you on GitHub. ([#682](https://github.com/Hankaws/aperture/pull/682))
- **Sign-in, connecting GitHub and saved data use tighter settings.** There is nothing to do. If you are signing in or connecting GitHub at the moment the site is updated, start that once more. ([#682](https://github.com/Hankaws/aperture/pull/682))
- **An account keeps up to 200 projects, 100 MB together, and a project up to 20 teams.** When there is no room, the editor says so and your files stay in this browser until you delete a project. ([#683](https://github.com/Hankaws/aperture/pull/683))
- **Your own bot keeps your newest 200 chats, and every one you pinned.** It listed the newest 100 and kept older ones where nobody could open them. Now you see 200, and what is past that is removed the next time you chat. ([#683](https://github.com/Hankaws/aperture/pull/683))
- **A finished background task leaves less behind.** The copy of your project it was given goes when it is done. Tasks older than 30 days are removed for everybody, also in a project nobody opens, and so are sign-ins that ran out. Finished tasks take up to 100 MB of an account; past that the oldest go first. ([#683](https://github.com/Hankaws/aperture/pull/683))
- **More actions have a limit per minute.** Saving settings, starting background tasks and opening projects now do too. The limits are far above what a person does by hand, and the message says to wait a few seconds. ([#683](https://github.com/Hankaws/aperture/pull/683))
- **A change you have not applied yet loads nothing from other sites.** The page check, the pictures before and after, and the preview draw its page from your files alone. The preview names what is missing, such as fonts from Google, and loads it when you press Load them now or apply the change. ([#674](https://github.com/Hankaws/aperture/pull/674))
- **Aperture Agent Check on npm moves to 1.1.0.** The package version goes from 1.0.20 to 1.1.0, so the `agent-check-v1.1.0` tag publishes it ([#451](https://github.com/Hankaws/aperture/pull/451)).
- **Tab with a Claude key uses Claude Haiku 5.5.** It is the newer small Claude model and costs a tenth of the old one, which Anthropic promised only until 15 October. ([#670](https://github.com/Hankaws/aperture/pull/670))

### Fixed

- **A password in a file stays when an agent edits around it.** The agent reads `[redacted]` where a file has a key or a password, and Aperture puts the real value back. It did not always find the place: a file the agent moved said `[redacted]` afterwards. Now it does, and a change that would still lose a value waits with a note that says so. ([#679](https://github.com/Hankaws/aperture/pull/679))
- **Notes on a change can be read.** The editor counted them and held Apply back, without showing what they say. They are above the change now, each with its line and its own Dismiss, and "Safe to apply" is said once none is open. Where a change writes over a line with a password, you can keep yours and apply the rest. ([#679](https://github.com/Hankaws/aperture/pull/679))
- **Aperture Bot keeps the passwords in the files it changes.** It wrote `[redacted]` over them, and its own test run saw that too. An edit that would lose one now goes back to the model with the reason. ([#679](https://github.com/Hankaws/aperture/pull/679))
- **A pull request by Aperture Bot names the files it refused to change.** Until now you read that only when there was no pull request. A file that git ignores no longer ends its run, and moving a file to a place it may not write no longer removes the old one. ([#679](https://github.com/Hankaws/aperture/pull/679))
- **Aperture Bot reads an issue as you see it on GitHub.** What is hidden in its text is left out, in its reviews and its chat too. ([#679](https://github.com/Hankaws/aperture/pull/679))
- **Agent Check gives your tests what a normal workflow step has,** and updates only the comment it posted itself. ([#679](https://github.com/Hankaws/aperture/pull/679))
- **An inline edit with nothing selected asks you to select code first.** Its answer used to take the place of the whole file. ([#681](https://github.com/Hankaws/aperture/pull/681))
- **You can leave a project that was deleted on another device.** The editor said that it is no longer available, and then would not open any other. Now it asks once, because the files are only in this browser, and goes on. ([#683](https://github.com/Hankaws/aperture/pull/683))
- **Signing out does not drop work without a word.** On a page without the editor it now saves the open project first, too. If your account does not have all of it, for example because it is full, you are asked before it goes from this browser. When a sign-out there did not go through, the sample project had taken your project's place. ([#683](https://github.com/Hankaws/aperture/pull/683))
- **The guide for a first visit says where your code is kept when you sign in.** It only said that it stays in this browser. ([#683](https://github.com/Hankaws/aperture/pull/683))
- **The editor stays inside its window.** With a few replies from your own model in Composer the whole page became taller than the window and scrolled: the title bar, the verdict of the checks and Apply slid out of sight. On a phone one plan was enough. On Windows and Linux a second scrollbar stood beside the editor, with nothing to scroll. ([#685](https://github.com/Hankaws/aperture/pull/685))
- **Without an account, nothing says that a save failed.** Typing or pressing Apply showed "Could not save this project" and "Not saved" to visitors who have no account to save to. The status bar now says "This browser only", and the button for a new project says to sign in before it asks for a name. Sign in from another tab, and what is open is saved to your account. If your session has ended, the message says that instead of leaving you to guess. ([#685](https://github.com/Hankaws/aperture/pull/685))
- **On a phone, a message no longer covers the navigation.** Messages came up at the bottom, over Files, Code and Composer and over "Not saved", for up to 12 seconds. They now come up at the top, under the title bar. On a computer they stay at the bottom right. ([#675](https://github.com/Hankaws/aperture/pull/675))
- **The Aperture logo in the app goes to the front page.** In the sidebar, on a computer and in the phone menu, pressing **Aperture** opened the editor again. Now it takes you to the front page, as the Aperture name on the site does. The project name under it and **Editor** still open the editor. On a phone, the name at the top of the other app pages does the same: it goes to the front page when it says Aperture, and still opens the editor when it shows your project. ([#665](https://github.com/Hankaws/aperture/pull/665))
- **A free OpenRouter model no longer looks like it works without a key.** The field said the key was optional, then the test came back "No cookie auth credentials found." OpenRouter still needs a key for a free model. The field now says so, save refuses to pretend it worked, and the test says to paste a free OpenRouter key. ([#644](https://github.com/Hankaws/aperture/pull/644))
- **Staging sign-in failures report immediately with one bounded retry.** The staging smoke check reports a failed email sign-in right away and waits once when the server asks it to try again. ([#661](https://github.com/Hankaws/aperture/pull/661))
- **Bounded semantic search queries and deterministic event-loop yield tests.** `semantic_search` caps long queries at 2,000 characters, and `parallel.test.ts` verifies yields and delay caps deterministically without runner-throughput flakes. ([#661](https://github.com/Hankaws/aperture/pull/661))
- **The key of a custom endpoint stays with its own server.** When you saved another address and left the key blank, the old key went along to the new server. Now it is removed, and Settings says so before you save. ([#670](https://github.com/Hankaws/aperture/pull/670))
- **A request that is too large is turned away sooner.** Aperture stops reading where the limit is, instead of taking in the rest first. ([#670](https://github.com/Hankaws/aperture/pull/670))
- **Claude keeps its train of thought.** Claude thinks before every step of a run, and Aperture threw those thoughts away, so at the next step it saw what it had done but not why. They now go back to it. What a run has already sent is now read from Anthropic's cache for less, so a run of many steps costs less than before. A short one can cost a little more. ([#651](https://github.com/Hankaws/aperture/pull/651))
- **Aperture can be set up on Windows.** `npm run dev`, `npm run build` and `npm test` stopped with an error there. ([#648](https://github.com/Hankaws/aperture/pull/648))
- **Agent Check finds a monorepo's packages on Windows and macOS.** A folder can have two names there, so it could say that nothing was installed and not run the tests. ([#648](https://github.com/Hankaws/aperture/pull/648))
- **A test script that only swaps its quotes still counts.** With `'` or with `"` the same tests run, but the checks refused to count them as a pass. ([#648](https://github.com/Hankaws/aperture/pull/648))
- **Aperture Bot's token budget counts what a model thinks.** Grok and Gemini report that apart from what they write, so a run could use more than the budget you set. ([#640](https://github.com/Hankaws/aperture/pull/640))
- **The agent finds the right file more often.** Its search read only the first part of a large project and could answer with three pieces of the same file. It now looks through every file and shows one place in each, and it starts with a list of the files closest to your task instead of the first ones by the alphabet. Words in languages other than English count too. ([#618](https://github.com/Hankaws/aperture/pull/618))
- **A reply that broke off is no longer taken for a whole one.** If the connection dropped or the provider sent an error halfway, the half you got was shown as the answer, and a change cut short could be offered to you. The run now stops and says that the step may still be charged. A reply that hit its length limit says so. ([#615](https://github.com/Hankaws/aperture/pull/615))
- **A short outage no longer ends a run.** Every run now waits and tries again up to twice when the provider is busy, has a fault or cannot be reached: also in a project that is not saved, and with a model on your own computer. A request that may already have been charged is never sent twice. ([#615](https://github.com/Hankaws/aperture/pull/615))
- **The agent finishes a change when a part of it did not go in.** A model often sends several edits at once. When one of them matched nothing in the file, the run ended with the others, and neither the model nor you were told. Now the model hears which one was refused and can put it right. ([#612](https://github.com/Hankaws/aperture/pull/612))
- **Reloading during a save no longer looks like another device.** If the page went away while a save was on its way, as phones do by themselves, Aperture said the project was saved elsewhere and saved nothing more until you chose a copy. Now it knows its own save and goes on from it. ([#673](https://github.com/Hankaws/aperture/pull/673))
- **A save that failed is tried again by itself.** Until now it waited for your next edit, so if you had finished typing, your last change stayed in this browser only. The editor now tries again after a few seconds, then less often, and at once when your connection is back. You get one message for the whole outage. "Not saved" now also shows on a phone, and a tap on it tries right away. ([#673](https://github.com/Hankaws/aperture/pull/673))
- **A lost connection no longer looks like another device.** When a project was saved but the answer never came back, as on a weak phone connection, the editor did not know. It refused the next save with "This project was saved from another device" and saved nothing more until you chose a copy. It now recognises its own save and carries on. A real conflict with another device is still reported. ([#673](https://github.com/Hankaws/aperture/pull/673))
- **A message no longer sits on the button you want to press.** After Apply, "Applied 1 file" could cover "Keep now" or the next Apply. The click went to the message, and with the mouse resting on it the message never went away. A message with nothing to press now lets the click through and leaves on time. Errors, and messages with a button such as Undo, still hold still while you point at them. ([#673](https://github.com/Hankaws/aperture/pull/673))
- **Known security holes in the packages are patched.** All six were in tools that only run while Aperture is built and checked (`cross-spawn`, `minimatch`, `semver`), one of them critical, on Windows. None was in the live app. Better Auth moves to 1.6.35, the newest version that works with Grok's sign-in. Five holes stay open in it, all in features Aperture does not use, and a test fails if one of those is ever switched on. ([#667](https://github.com/Hankaws/aperture/pull/667))

## 0.55.2 - 2026-12-24

### Fixed

- **Check a PR reads public pull requests only.** With a connected GitHub account it now asks GitHub first whether the repository is public. For a private repository, add Agent Check to it instead. ([#662](https://github.com/Hankaws/aperture/pull/662))
- **Applying one change no longer throws away the others.** When two changes waited, **Keep this copy** rejected everything on the other one, even work in other files, and applying a single file did the same to every other change to that file. Now the others go on waiting. One is dropped only if it answers the same task, as in Best of 3, or if nothing of it is left to put in. You see its name before you press Apply, and Undo brings it back. A background run also joins the change that waits, unless both changed the same lines. And **Apply** and **Discard** in your bot's panel are only ever about the change it asked for, not about another one on screen. ([#653](https://github.com/Hankaws/aperture/pull/653))

## 0.55.1 - 2026-12-24

### Fixed

- **A check with a very slow pattern no longer holds up the work.** Your project's own patterns now have a time limit. When it is over, the Project checks row is red and names the check that took longest, so you know which one to make simpler. File patterns with many stars are read as fast as any other. ([#652](https://github.com/Hankaws/aperture/pull/652))
- **Large pull requests and long files are checked faster.** A pull request with 100 large files now takes about 2 seconds to judge instead of 6.5. The checks that run on Aperture's server have a time limit too, and say so when they reach it. ([#652](https://github.com/Hankaws/aperture/pull/652))
- **Project notes that a later version saved can be read.** This version keeps up to 24 notes for a project, a later one more. After going back from it, the agent refused to work in such a project and Settings could not show its notes. Now both can, and a run gets the notes that fit. ([#650](https://github.com/Hankaws/aperture/pull/650))
- **Gemini can finish a task.** Each task stopped at its second step, because Google's model wants its own steps back with the signature they came with, and Aperture dropped it. The model also thinks before it answers. That used up the room for a long answer, and left Tab empty. Both have more room now, and Tab asks Gemini 3.5 Flash-Lite, which thinks the least. A project with a daily token limit sets that room aside before each step and gives back what was not used, as it does for Claude. ([#649](https://github.com/Hankaws/aperture/pull/649))
- **You can add a Gemini key made since 28 May.** Google AI Studio now makes keys that start with `AQ.`, and Aperture took only the older kind, which starts with `AIza`. It takes both now, and hides both wherever it hides keys. ([#649](https://github.com/Hankaws/aperture/pull/649))
- **Tab works with a Claude key.** It asked for a single line in a way that Anthropic refuses, so there was never a suggestion. ([#649](https://github.com/Hankaws/aperture/pull/649))
- **A reply from a server you connect has bounds.** Aperture now reads up to 16 MB of what a custom endpoint, a connected tool or an outside agent sends back. The numbers that a model gives its tool calls only tell them apart, whatever they are. ([#649](https://github.com/Hankaws/aperture/pull/649))

## 0.55.0 - 2026-12-24

- **Inspect deletion recovery safely.** Add a private read-only journal/primary health check and explicitly confirmed completion of an already-fenced exact deletion claim; improve project settings selection and retry during browser acceptance. ([#589](https://github.com/Hankaws/aperture/pull/589))

### Added

- **The sign-in splash rests three faces above the button.** They blink, glance and tilt, each on its own beat. The sign-in page, the bot gate and the chat gate use the same stack: the faces, the title, one sentence, then the button. The legal note sits under the button. Done nods, and Stuck tilts from side to side, then rests. Both were still, because Done's eyes are closed and Stuck only blinked. Reduced motion leaves the faces still. ([#642](https://github.com/Hankaws/aperture/pull/642))
- **An outside agent knows the conversation.** Each message used to reach it alone, so "make it shorter" meant nothing to it. It now gets the chat so far with every message, as Aperture's own agent does. Keys are hidden in it, and Composer says that the chat goes to that agent. ([#606](https://github.com/Hankaws/aperture/pull/606))
- **An outside agent can open and change your project's files as it works.** An agent built with the Agent Client Protocol's own kit got your task but none of your files. It is now told which files there are, and can read and write them. Secrets files stay closed, keys stay hidden, and your project changes only when you press Apply. ([#603](https://github.com/Hankaws/aperture/pull/603))
- **You can answer an outside agent that asks first.** Agents such as Claude Code ask before they run a command or change a file, and Aperture had no way to reply. Composer now shows the whole step with the agent's choices and passes on your answer. In a background job nobody is there to ask, so the agent is told no and the job's reply says so. Agents built with the Agent Client Protocol's own kit can now connect too. ([#601](https://github.com/Hankaws/aperture/pull/601))
- **A rehearsal for a staging site.** One run signs two test people in to a copy of Aperture and checks that their projects, settings and notes stay apart and that a deleted account leaves nothing behind; another raises the number of users step by step. Both refuse any database with a real account in it. ([#596](https://github.com/Hankaws/aperture/pull/596))

### Fixed

- **Opening a finished background job no longer drops the change that waits for Apply.** Where both changed the same file, Apply wrote only the newer one and called the other applied as well. Now it writes both. Where both changed the same lines, the job's change gets its own copy and you keep one of the two. A patch you import works the same way, and one made of several commits no longer loses the earlier ones. Neither can be opened while Composer is still working. A background run opens even if you changed its lines since, and asks whose to keep: before, you had to run it again. ([#641](https://github.com/Hankaws/aperture/pull/641))
- **Deleting your account works on Grok's hosting.** This version asks for a second, separate record before it deletes an account, and that hosting has no place for one, so every deletion would have been refused. ([#634](https://github.com/Hankaws/aperture/pull/634))
- **OpenAI and DeepSeek keys work with today's models.** DeepSeek ended the model Aperture asked for on 24 July, so the agent, Tab and bots could not use a DeepSeek key. OpenAI ends both of ours on 14 January, and refuses a field that we sent it. The agent now uses DeepSeek Flash and GPT-6 Sol, and Tab uses DeepSeek Flash, GPT-6 Luna and Grok 4.3. ([#636](https://github.com/Hankaws/aperture/pull/636))
- **Clear chat keeps a change that still waits for Apply.** The change went away with the chat, without a question or a way back, and so did an answer Composer was still writing. The run it belongs to now stays, and a message says why, until you apply or reject the change. A change that had waited for more than 40 messages was also gone after a reload; now it is still there ([#632](https://github.com/Hankaws/aperture/pull/632)).
- **Stop in Composer ends the work, not just the display.** Hosted on Vercel, a stopped run could go on out of sight until its time was up, and a paid model could go on charging. Stop now reaches it, in Composer and in your bot's private chat. ([#608](https://github.com/Hankaws/aperture/pull/608))
- **An outside agent's follow-up builds on the change that still waits for Apply.** It was sent your files without that change, so its next change to the same file replaced the first. ([#606](https://github.com/Hankaws/aperture/pull/606))
- **Ask mode edits nothing with an outside agent either.** A change the agent reported while you were only asking was still offered for review. It is now left out, and the reply says so. ([#603](https://github.com/Hankaws/aperture/pull/603))
- **You see a connected tool's whole request before you allow it, and a long one can be sent.** The card showed one cut-off line, and a request over 2,000 characters always failed. It now lists every argument in full and sends exactly that. It checks the project's settings again when you confirm, says whether anything was sent, and does not offer the same change twice after a reload. The agent is told what you decided. ([#602](https://github.com/Hankaws/aperture/pull/602))
- **A background job says which tool changes it did not send.** Nobody is there to allow them, and they used to disappear without a word. ([#602](https://github.com/Hankaws/aperture/pull/602))
- **You can read the reply of every finished background job.** One that changed no files had no button to open it. ([#601](https://github.com/Hankaws/aperture/pull/601))
- **An outside agent shows its progress while it works.** Its words, plan and steps now appear in Composer as they arrive, instead of all at the end. Its changes still wait until it has finished. ([#600](https://github.com/Hankaws/aperture/pull/600))
- **An outside agent's small edit no longer replaces the whole file.** Agents such as Claude Code send only the lines they changed, and Aperture took those lines for the whole file. They now go in their place. A change that does not fit, or touches a secrets file, is refused and named. Long files are sent whole, and a key hidden from the agent keeps its value. ([#599](https://github.com/Hankaws/aperture/pull/599))
- **An outside agent's error says what went wrong.** It could show as finished, and the task was sent twice. Stop now tells the agent to stop. Access tokens over 256 characters never worked: if you saved a longer one, add the agent again under Settings → Agents. ([#599](https://github.com/Hankaws/aperture/pull/599))
- **You can build a plan with several workers while a notification shows.** The plan was drawn over the worker list, so its buttons could not be clicked. The status bar now says "You apply" instead of "Manual", which read like the project's autonomy setting. ([#597](https://github.com/Hankaws/aperture/pull/597))
- **Work saved while a new version rolls out is kept.** Edits made in the old version during the switch now appear in your project, an account deleted then leaves nothing behind, and coming back in the same browser no longer makes a second copy of the project. ([#595](https://github.com/Hankaws/aperture/pull/595))
- **A dropped database connection no longer takes the server down.** If the database restarted or failed over during a request, the whole server could stop with it. Now only that request fails. ([#594](https://github.com/Hankaws/aperture/pull/594))
- **A project's daily budget holds across midnight UTC.** An agent step that was waiting as the day changed could clear the new day's usage, so a spent budget could be spent again. ([#594](https://github.com/Hankaws/aperture/pull/594))
- **Restored projects wait for you to confirm their settings.** After a database restore, a project you had since tightened could run with its old, looser settings. Each one now runs as Manual until you confirm it under Settings → Agents. ([#593](https://github.com/Hankaws/aperture/pull/593))
- **A revoked session stops at once, and stays revoked after a database recovery.** Signing out or losing a session now takes effect on the next request instead of up to five minutes later. Sessions, agent tokens, approvals and saved keys from an older backup no longer work after a restore: sign in and connect your keys again. ([#592](https://github.com/Hankaws/aperture/pull/592))
- **Project settings show only the project you picked.** Changing project left the previous one's budget and notes on the page beside the new ones. ([#592](https://github.com/Hankaws/aperture/pull/592))

- **Keep isolated recovery databases off the live application path.** Refuse marked restoration targets across application queries, sign-in, automation and deployment migrations; prevent ambiguous project budget saves. ([#591](https://github.com/Hankaws/aperture/pull/591))

- **Coordinate payments and account cancellation safely.** Verify checkout and subscription status before replacement or deletion, prevent conflicting billing operations, and stop foreground agents when the account is revoked. ([#585](https://github.com/Hankaws/aperture/pull/585))
- **Prevent deleted account data from returning.** Reject stale account writes and cached sessions, cancel background workers on lost claims, and test database concurrency before release. ([#584](https://github.com/Hankaws/aperture/pull/584))
- **Keep project and account deletion scoped to saved data.** Retain job audit history through ordinary pruning, remove it with its owning project, and show advisory memory conflicts without editing notes. ([#583](https://github.com/Hankaws/aperture/pull/583))
- **Switch projects without stale saves or cross-project local data.** Wait for the outgoing save, keep newer edits and review state safe from delayed responses, and keep secret files and browser-only history out of other projects. ([#582](https://github.com/Hankaws/aperture/pull/582))

- **Rotate saved encrypted project and bot content safely.** Move workspace files, chat, memory, schedules and job results under the current key without overwriting concurrent edits; verify all encrypted storage before retiring an old key. ([#581](https://github.com/Hankaws/aperture/pull/581))

- **Sandbox approval is limited to one exact project, command, file snapshot and host list.** Approve a fresh five-minute grant; stale, reused or policy-blocked grants no longer extend sandbox access. ([#580](https://github.com/Hankaws/aperture/pull/580))

- **Keep local background runs reviewable after their first project save.** Continue reviewing the original result without letting an automatic fix inherit a newly assigned project's memory. ([#579](https://github.com/Hankaws/aperture/pull/579))

- Let project controls wrap on narrow editor layouts so the project selector remains fully visible and operable. ([#552](https://github.com/Hankaws/aperture/pull/552))
- Reserve enough minimum width for project actions so the Create project control is not compressed or obscured on narrow layouts. ([#554](https://github.com/Hankaws/aperture/pull/554))

- **Durable agent job audit events.** Record queued, started, paused, resumed, retried, completed, failed and stopped transitions atomically without storing prompts or execution content. ([#552](https://github.com/Hankaws/aperture/pull/552))

### Added

- **Verify isolated restored databases before cutover.** Replay existing independent deletion authorizations on explicitly approved isolated targets, quarantine stale jobs and local authorization artifacts, and fail closed on recovery inconsistencies. ([#590](https://github.com/Hankaws/aperture/pull/590))

- **Protect account deletions across disaster recovery.** Require independently recorded deletion authorization before completing a real account purge, keep interrupted requests fenced, and verify the journal before restoring older backups. ([#588](https://github.com/Hankaws/aperture/pull/588))

- **Rehearse recovery before releasing saved account data.** Test authenticated backups, independent database restoration, deletion-fence reconciliation, stale work quarantine and a second restore after encryption-key rotation. ([#587](https://github.com/Hankaws/aperture/pull/587))

- **Expand release checks for saved projects and account privacy.** Verify that same-name projects keep their own files, settings and memory, including across devices, and that deleting one test account cannot expose its data or damage another account. ([#586](https://github.com/Hankaws/aperture/pull/586))

- **Background memory context receipts.** Keep sealed, project-scoped memory selection metadata on completed scheduled and server jobs, and retain separate initial and automatic-fix receipts for browser runs. ([#578](https://github.com/Hankaws/aperture/pull/578))

- **Portable project memory backups.** Download saved notes as versioned JSON, review a non-destructive import or explicitly restore a whole backup, and protect against concurrent changes using the destination revision. ([#577](https://github.com/Hankaws/aperture/pull/577))

- **Memory context receipts.** Inspect the saved memory revision, ordered note references and context size for completed Aperture model turns without copying note text into the chat. ([#576](https://github.com/Hankaws/aperture/pull/576))

- **Preview project memory in Composer.** Inspect the ordered reference notes for the current draft, excluded-note counts and memory character budget without starting a model run or recording retrievals. ([#575](https://github.com/Hankaws/aperture/pull/575))

- **Review project memory.** Search saved notes, filter by category, lifecycle status or recorded server retrievals, sort by usage, and reload an open edit without losing its identity or overwriting a changed note. ([#574](https://github.com/Hankaws/aperture/pull/574))

- **Project memory retrieval statistics.** See each note’s server context retrieval count and last recorded retrieval in project settings, with no prompt logging or automatic archiving. ([#573](https://github.com/Hankaws/aperture/pull/573))

- **Archive and restore project memory.** See whether notes came from manual entry or an approved suggestion, archive them without deleting them, and restore them without automatically enabling them. ([#572](https://github.com/Hankaws/aperture/pull/572))

- **Review related project memory.** Compare a proposed note with similar saved notes before approving it; editing the draft or changing the saved revision requires fresh review. Existing notes are never automatically replaced. ([#571](https://github.com/Hankaws/aperture/pull/571))

- **Memory intelligence foundation.** Normalize Unicode when checking approved project memory for duplicates and add an advisory related-note classifier for future review workflows. ([#570](https://github.com/Hankaws/aperture/pull/570))

- **Task-aware project memory.** Rank enabled project notes by task relevance in Composer while prioritizing decisions and conventions and preserving the existing context limit. ([#568](https://github.com/Hankaws/aperture/pull/568))

- **Project memory suggestions.** Review, edit or dismiss lessons from verified fixes, repeated failed checks and design decisions in Composer. Only approved notes enter shared memory. ([#567](https://github.com/Hankaws/aperture/pull/567))

- **Shared project memory.** Save decisions, conventions, past failures and solutions in project settings. Builders and reviewers use the same enabled notes for each Composer run. ([#566](https://github.com/Hankaws/aperture/pull/566))

- **Saved project teams.** Reuse Composer builder and reviewer roles, preferred models, file assignments and build order across plans. Loading a team leaves execution up to you. ([#565](https://github.com/Hankaws/aperture/pull/565))

- **Coordinated Composer crews.** Choose parallel or dependent builders, preview their order, and pass staged files to downstream workers. Conflicting assignments are blocked before launch and skipped workers do not incur turn charges. ([#564](https://github.com/Hankaws/aperture/pull/564))

- **Agent notifications.** See unread job outcomes, budget warnings and pending approvals in Composer. Mark job alerts read across devices without dismissing live requests. ([#563](https://github.com/Hankaws/aperture/pull/563))

- **Recurring project tasks.** Schedule daily, weekly or custom Composer runs on saved files, with project permission and budget checks. Requires a server timer. ([#562](https://github.com/Hankaws/aperture/pull/562))

- **Project agent recovery.** Retry busy model providers up to twice within the turn deadline, checking the budget again before each attempt. ([#561](https://github.com/Hankaws/aperture/pull/561))

- **Project execution budgets.** Limit daily estimated tokens and cost, turn duration and simultaneous background jobs in project settings. ([#560](https://github.com/Hankaws/aperture/pull/560))

- **Agent board activity timeline.** Browse the latest 100 lifecycle events for the active project in newest-first order, with timestamps and job references, without exposing execution prompts or outputs. ([#553](https://github.com/Hankaws/aperture/pull/553))
- **Project execution policies.** Add project-level controls for scripts, external network access, MCP tools and background jobs, enforced at server entry points and applied to local-model tool access, configurable in Settings ([#554](https://github.com/Hankaws/aperture/pull/554)).
- **Project permission audit history.** Append a timestamped snapshot only when execution permissions change, and show the latest 50 changes in project settings without recording prompts, files or execution output. ([#559](https://github.com/Hankaws/aperture/pull/559))
- **Project activity dashboard.** Show per-project job totals, expose failure details, and retry failed or stopped jobs from their encrypted payloads when the project policy and plan allow it. ([#550](https://github.com/Hankaws/aperture/pull/550))
- **Project-scoped execution consent.** Script approvals apply only to the project where the person granted them, only to the hosts shown on the consent card, and never carry into unattended background jobs. ([#549](https://github.com/Hankaws/aperture/pull/549))
- **Pause queued agent jobs.** Pause a job before execution, resume it later from its encrypted payload, and keep its account slot reserved while paused. Running jobs remain stoppable but are not falsely presented as checkpointed. ([#548](https://github.com/Hankaws/aperture/pull/548))
- **Project-scoped agent job history.** Background jobs, polling, and queued-job recovery are scoped to the active project; the editor can inspect recent completed jobs without mixing work across projects. ([#547](https://github.com/Hankaws/aperture/pull/547))
- **Project autonomy controls.** Set a project to inherit the account default or choose Manual, Supervised or Autonomous; rename projects without leaving the editor. ([#544](https://github.com/Hankaws/aperture/pull/544))
- **Project autonomy modes.** Configure Manual, Supervised or Autonomous workspace behaviour. Manual blocks background jobs; higher-risk capabilities remain subject to existing approval gates. ([#542](https://github.com/Hankaws/aperture/pull/542))
- **Recoverable queued agent jobs.** Store sanitized execution inputs encrypted at rest and resume jobs that were queued but never claimed after a server restart. In-flight jobs are not replayed automatically. ([#542](https://github.com/Hankaws/aperture/pull/542))
- **Multi-project storage foundation.** Add an owned project registry, isolated encrypted workspace snapshots, optimistic revisions and per-project autonomy overrides. Existing saved workspaces are migrated into a project without rewriting their encrypted contents. ([#542](https://github.com/Hankaws/aperture/pull/542))

### Fixed

- **Stale-job cleanup respects project boundaries.** Listing or starting work in one project no longer marks another project's abandoned jobs as failed or releases its queue slots. ([#552](https://github.com/Hankaws/aperture/pull/552))

- **Ctrl+Z stays in the file you are looking at.** After you opened another file, Ctrl+Z took back the switch itself: it wrote the last file's text into the open one, and saved it. The same happened with a file of the same name when you opened another project. Each file now has its own Ctrl+Z and Ctrl+Y, and they go on where they were when you come back to it, rename it, or open or close the preview, which used to lose them. When something else changed the file while you were away, they start new there ([#614](https://github.com/Hankaws/aperture/pull/614)).
- **A search hit in a file you had open before is on screen again.** The cursor went to the line, but the view stayed where you had left the file. The same goes for a definition, a reference, a problem and a pull request check's note ([#614](https://github.com/Hankaws/aperture/pull/614)).
- **Undo keeps what you typed after Apply.** Undo put every file of a run back as it was before, so what you had typed in them since, or a later run had changed, was gone without a warning. The same went for the Undo of a rename, a replace in all files, a quick fix and a design edit. Undo now takes out only that change. The change waits again, and Apply puts everything back as it was. Where you rewrote the same lines, nothing is undone yet: a message names them, and "Undo anyway" is up to you. An earlier run can be undone while the later ones stay, and Revert works the same way: it used to refuse when a file had changed since. A run applied before this update is still put back whole ([#616](https://github.com/Hankaws/aperture/pull/616)).
- **Sandbox approvals are bound to the exact execution.** Allowing an external-network script now approves only its current sanitized workspace, script contents and listed hosts. The approval expires after five minutes and can be used once; changing the project or replaying the token requires a new approval. ([#541](https://github.com/Hankaws/aperture/pull/541))

## 0.54.8 - 2026-12-23

### Fixed

- **Stopped and failed runs count toward your session cap.** Your provider charges for a run you stop partway, but the cap only counted runs that finished, so stopping and trying again could go past it. Stopping a background job now also ends its call to the model. A call your provider refuses still counts for nothing ([#609](https://github.com/Hankaws/aperture/pull/609)).
- **A new account's first page has its model menu.** That page asks for the account several times at once. When two of the requests made the account's settings row at the same moment, one failed, and the editor stayed without its model menu and background jobs until it was reloaded. Now one makes the row and the others read it ([#604](https://github.com/Hankaws/aperture/pull/604)).
- **A follow-up builds on the change that still waits for Apply.** When you sent another message before applying a change, the new one could cut a long file off after 20,000 characters, undo the first change, or be left out by Apply, and its own Apply and Reject could do nothing. Aperture's last change to a file now holds the ones before it, and Apply writes what the review shows. A password or key hidden from the agent is also kept when you edit that file by hand in between, and when the built-in Claude Code, Codex or OpenCode works on it in the background ([#605](https://github.com/Hankaws/aperture/pull/605)).
- **Apply keeps what you typed while a change waited.** When you typed in a file that had a change waiting, Apply wrote the change over the whole file and your lines were gone, without a warning. The change now goes on the file as it is: the review, its checks, Apply and the next message to the agent all work with your lines in place. Where you and the change rewrote the same lines, the review names them, and Apply waits until you pick "Keep mine" or "Use the change". Undoing a reply also leaves alone what you typed in files whose change still waits ([#611](https://github.com/Hankaws/aperture/pull/611)).
- **Agent Check reads `export type * from` as a re-export.** It took the line as a type named `from`, so a file that re-exports every type from another was said not to export a name it does, and a target that does not exist was never reported. It now forwards names like `export *`, and a missing target is named ([#539](https://github.com/Hankaws/aperture/pull/539)).

## 0.54.7 - 2026-12-20

### Added

- **The agent learns a rule from what you say, and keeps it in the browser.** "Don't use floats for money" or "Remember: keep money in integer cents" is followed on the next turn. A task is not a rule. Nothing is written to the account or to the open-source repository. A rule for one project still goes in `.aperture/lessons.md` when you ask ([#524](https://github.com/Hankaws/aperture/pull/524)).
- **A debugger, as a choice.** When a new bot asks what to help with, Find the bug is one of the answers: it names the cause as path:line, then the smallest fix and the test that would have caught it. Composer has the same choice in its mode menu, next to Ask, Plan and Edit. The chat still shows what you typed. The model is told to work as a debugger, and nothing lands before Apply ([#528](https://github.com/Hankaws/aperture/pull/528)).
- **A change you keep teaches the next run.** Applying a diff remembers one line, in this browser, for this project: what you kept and in which file. The next run prefers that shape of change. A dismissal still says what not to repeat. Nothing is written to the account, and accepting a lesson does not count as a change to copy ([#531](https://github.com/Hankaws/aperture/pull/531)).
- **A connection test says why the handshake failed, and what to change.** An expired certificate, a self-signed one, a name that does not match, or a missing chain is named, with the fix. A model the provider no longer serves points at the model list. An answer that takes 8 seconds or more says to pick a smaller model or a closer endpoint. A short answer is unchanged. The same line is what a Composer turn, an inline edit, and a bot chat show when the call fails, not only the test in Settings. In Settings the result sits on its own row: what happened, then what to change, instead of wrapping into the buttons ([#533](https://github.com/Hankaws/aperture/pull/533)).
- **The check is a picture, not only a sentence.** Under the verdict, and on the bot's hand-off, four tiles say what is red, what was already failing, what was already there, and what is still waiting. A zero is left out ([#537](https://github.com/Hankaws/aperture/pull/537)).
- **A slow turn says so.** A connection test that takes 8 seconds, or a Composer or bot turn that takes 20, says to pick a smaller model or a closer endpoint. The sentence is under the answer, not inside it ([#537](https://github.com/Hankaws/aperture/pull/537)).
- **A certificate is named before it expires.** A working connection whose certificate runs out within 14 days says so, on the test and on the next turn. One that has already expired says that too ([#537](https://github.com/Hankaws/aperture/pull/537)).

### Changed

- **A reply ends on the check, not on the model saying done.** When Composer stages a change, the last line is Aperture's: checked, not done because a check is red, or not checked at all. A trailing "Done" from the model is dropped. The empty chat and the front page say the same thing ([#525](https://github.com/Hankaws/aperture/pull/525)).
- **The bot talks like the three it was measured against.** A reply is one claim and the number, title or check it rests on, with no greeting and no "done" unless a check it read says so (as Grok answers, and as The Agency's reality checker holds a claim). On a repository with more than one bot, a task has one owner: the bot names the teammate it fits and stops, instead of doing their work (as OpenBot keeps one owner). The bot on GitHub follows the same rule about "done" ([#526](https://github.com/Hankaws/aperture/pull/526)).
- **The bot chat follows the project's lessons.** Before it answers, it reads `.aperture/lessons.md` on the default branch and follows a lesson where it applies. A missing file, or a line that is not a lesson, changes nothing. The lessons are notes: they still do not let the bot change the repository ([#527](https://github.com/Hankaws/aperture/pull/527)).
- **A failed check teaches the next run.** The lesson keeps the failure itself ("Last time: Types failed in src/a.ts"), not only a general rule. The same failure is not added twice. A different one is. When the bot's check is red, the next attempt on that task is told the same line ([#529](https://github.com/Hankaws/aperture/pull/529)).
- **The open file reads as one surface.** The active tab sits on the same ground as the path under it, with a blue edge instead of a box around every tab. The path is in the same monospace as the code. Search in the title bar is a field, not a flat strip ([#534](https://github.com/Hankaws/aperture/pull/534)).
- **A working bot looks alive.** While it thinks or works, the face looks from side to side and a ring breathes around it. Idle is unchanged: it still only blinks. The ring stops when motion is reduced ([#535](https://github.com/Hankaws/aperture/pull/535)).
- **A step shows whether it is still the one in progress.** In Composer, a finished step ends with a check. The latest one, while the turn is still running, keeps a pulsing dot. In the bot chat, what it is reading is a pill with that same dot, and what it already read stays as quiet pills with a check ([#536](https://github.com/Hankaws/aperture/pull/536)).

### Fixed

- **Agent Check no longer says a type-only import runs.** For a package that is not in `package.json` and is imported only for its types (`import type`, `export type … from`), as `@lezer/common` was, it said the import "runs only because" another package depends on it. Types are erased and never run, so it now says the type check finds them only because of that package, or, under pnpm and Yarn, that the type check cannot find them ([#532](https://github.com/Hankaws/aperture/pull/532)).

## 0.54.6 - 2026-12-19

### Added

- **A refused GitHub token offers another way to connect.** On the Bot page, "GitHub rejected that token" used to be the whole screen. It now offers GitHub's approval screen, a new pasted token (classic or fine-grained), and adding the workflow by hand with no token on the account. A token that can see no repository gets the same choice ([#520](https://github.com/Hankaws/aperture/pull/520)).
- **Tests for /check's GitHub reader.** Against a stubbed GitHub, a clean change is clear and mapped to its diffs, a broken one is red, and a missing pull request, GitHub's hourly limit, a diff too big and GitHub out of reach each say so. The API's diff stands in when the diff host refuses, a token goes only to GitHub's API, and a result is kept for ten minutes. `public-pull.server.ts` imports with relative `.ts` paths so the tests reach it ([#522](https://github.com/Hankaws/aperture/pull/522)).

### Changed

- **The privacy page names the account, the session, and bot memory.** Sign-in keeps the name, email, and encrypted sign-in tokens, and a password hash if one was set. A session records the IP address and the browser. A memory line kept for a bot stays until it is forgotten, the bot is removed, or the account is deleted ([#521](https://github.com/Hankaws/aperture/pull/521)).
- **The project, chats, memory, and jobs are encrypted at rest.** A saved project, a bot chat, a memory line, and a job's instruction and reply are sealed with the same key as a token. A row from before is still read, and sealed the next time it is saved. A copy of the database without the key cannot be read. The account's name and email stay findable for sign-in ([#523](https://github.com/Hankaws/aperture/pull/523)).

### Fixed

- **`@lezer/common` is declared in `package.json`.** The editor's type check imports its types, which were only installed because `@codemirror/autocomplete` depends on it ([#522](https://github.com/Hankaws/aperture/pull/522)).

## 0.54.5 - 2026-12-19

### Added

- **Settings lists the free models on a custom endpoint.** OpenRouter shows the models that cost nothing, including ones whose id starts with `~`. Ollama and LM Studio show the models that server has. Pick one; the field still takes a model id. OpenRouter's starting model is `openrouter/free` ([#517](https://github.com/Hankaws/aperture/pull/517)).
- **`npm run qa`.** Everything CI runs on a pull request, in one command: typecheck, lint and formatting, unit tests, the Agent Check and Aperture Bot bundle smokes, the demo end to end, the launch smoke and the accessibility audit. `--fast` runs the first three; `--only` and `--skip` pick steps ([#518](https://github.com/Hankaws/aperture/pull/518)).

### Changed

- **The code is formatted by Prettier, and CI checks it.** 332 files had drifted from `.prettierrc`; they were formatted once, with no other change, and `npm run format:check` now runs in CI. Platform and generated files are left out ([#518](https://github.com/Hankaws/aperture/pull/518)).

### Fixed

- **A custom endpoint's refusal says what the provider said.** OpenRouter's "Provider returned error" hid the real reason in its metadata. That reason is shown now, including when a provider such as NVIDIA says its function is degraded. A 400 for a name like `llama3.1` also says that OpenRouter ids look like `google/gemma-4-31b-it:free` ([#517](https://github.com/Hankaws/aperture/pull/517)).

## 0.54.4 - 2026-12-19

### Added

- **A sixth anonymous count: a passed-on link opened.** Links copied, posted or put in a pull request comment from /check carry `from=share`, which /check counts once and then drops from the address; the result's picture keeps the plain link. /proof shows it beside the results passed on, and its day table and bars show "passed on" too, with dates that fit a phone ([#514](https://github.com/Hankaws/aperture/pull/514)).
- **Unit tests for the agent's tools.** 20 tests pin down what each tool stages and tells the model: the locks on editing, paths that climb out of the project, secrets files, files too large to send, the lessons file, moves, deletes and review notes ([#515](https://github.com/Hankaws/aperture/pull/515)).

### Changed

- **/changelog is parsed on the server.** The page no longer sends the whole `CHANGELOG.md` to the browser; it shows the 12 newest releases, with "Show all" for the rest. Its script went from 213 kB to under 4 kB ([#515](https://github.com/Hankaws/aperture/pull/515)).
- **The daily Release check reads the live site.** `npm run release:verify` fails when `/api/health` is unhealthy, has a migration not run, or still runs a version older than the newest release an hour after it came out ([#513](https://github.com/Hankaws/aperture/pull/513)).
- **`npm run typecheck` covers `scripts/*.ts`.** Node runs those scripts with their types stripped, so a missing import there had got past it ([#513](https://github.com/Hankaws/aperture/pull/513)).

### Fixed

- **The agent's grep can no longer stall the server.** A pattern that makes the regex engine backtrack for minutes, such as `(a+)+$` or `a*a*a*b`, is searched as plain text, and the agent is told so; a regex sees at most 500 characters of a line, and a search stops after a second ([#515](https://github.com/Hankaws/aperture/pull/515)).

## 0.54.3 - 2026-12-18

### Added

- **One more anonymous count: a result passed on.** A checked result's picture shared, saved or copied, its link copied, or Post it on X, once per tab. /proof says how many in the last 30 days under the example counts, and the privacy page lists it ([#511](https://github.com/Hankaws/aperture/pull/511)).
- **`npm run release:publish -- --all`.** Every merged release not out yet, in one go after one confirmation, oldest first: releases skipped since the one before last go out without becoming GitHub's "Latest", and only the newest is built and tagged for npm ([#510](https://github.com/Hankaws/aperture/pull/510)).

### Changed

- **An older release never takes "Latest".** `npm run release:publish -- X.Y.Z` for a release older than one already out publishes it without becoming the latest, and says which newer release stays it ([#511](https://github.com/Hankaws/aperture/pull/511)).
- **`npm run release:verify` runs wherever publishing does.** It reads GitHub through the GitHub CLI when that is signed in, and straight from the API as before otherwise; its notes point to `release:publish` ([#511](https://github.com/Hankaws/aperture/pull/511)).
- **The launch smoke checks the counts end to end.** On a server of its own, a visitor's example, saved result and "Check every new change" are counted, and nothing is sent when the browser declines tracking ([#510](https://github.com/Hankaws/aperture/pull/510), [#511](https://github.com/Hankaws/aperture/pull/511)).

## 0.54.2 - 2026-12-18

### Added

- **One more anonymous count.** "Check every new change" (or "Send this to the person who can") pressed on a real result, in a tab where an example was opened first. /proof shows it beside the real checks that followed, each with its share of the examples opened, and the privacy page lists it ([#508](https://github.com/Hankaws/aperture/pull/508)).

### Changed

- **The accessibility audit checks /proof's chart.** On a server on the same computer, as in CI, it opens both examples first, so /proof is judged with its chart and table rather than empty. It never does that on a real site ([#508](https://github.com/Hankaws/aperture/pull/508)).

## 0.54.1 - 2026-12-18

### Added

- **"Does the example help?" on /proof.** The proof page now shows the anonymous counts: how often an example result was opened in the last 30 days, how many real checks followed one in the same tab, and the share that led on to one, with a bar chart of each day and the same days as a table ([#506](https://github.com/Hankaws/aperture/pull/506)).

### Changed

- **The counts are kept a year.** Each day's anonymous counts are deleted after a year, and the privacy page says so ([#506](https://github.com/Hankaws/aperture/pull/506)).

## 0.54.0 - 2026-12-18

### Added

- **Anonymous counts of the example result.** To see whether the example result helps people on to a check of their own, the site now counts three things a day: the home page's glance at a result opened, "What a result looks like" opened on /check, and a real pull request checked after an example in the same tab. Each is a number and nothing else, with no address, account or cookie. Each counts once per tab, and nothing is sent when the browser asks not to be tracked. The last 30 days are public at /api/counts, with how often an example leads on to a real check. The privacy page says all this ([#504](https://github.com/Hankaws/aperture/pull/504)).

## 0.53.2 - 2026-12-18

### Added

- **Code actions next to what you selected, on a phone.** With code selected on a touch screen, the bar under it (Explain, Fix this) now has Code actions too: rename, refactor, go to definition and the rest, for what you just picked out. The phone's own press-and-hold, its selection handles and its copy and paste are left as they are. The round Code actions button in the corner steps aside while the bar is showing ([#502](https://github.com/Hankaws/aperture/pull/502)).

## 0.53.1 - 2026-12-17

### Added

- **A glance at a result on the home page.** Before your first check, the home page shows what a result says: the example's verdict and the two things it flagged. Tap it for the whole example on /check, opened. "See one an agent got wrong" is still under it, for a real pull request ([#500](https://github.com/Hankaws/aperture/pull/500)).

## 0.53.0 - 2026-12-17

### Added

- **See what a check finds before you paste a link.** /check now has "What a result looks like": a recorded check of a made-up pull request, with a red row, one to look at and the map of changed files, shown at once and without reaching GitHub. The live examples are still there. The accessibility audit opens it too ([#498](https://github.com/Hankaws/aperture/pull/498)).
- **Find in file and Go to file on a phone.** The Code actions button by the code now also opens Find in file and the command palette (go to a file, a symbol or a command), which needed a keyboard before ([#498](https://github.com/Hankaws/aperture/pull/498)).
- **The release check names every release waiting to go out.** `npm run release:verify` now warns about each merged release that is not published yet, not only the newest, and says to publish them oldest first, as 0.51.0 and 0.52.0 had to be ([#498](https://github.com/Hankaws/aperture/pull/498)).

### Fixed

- **The editor's Find panel is easier to read and tap.** Its buttons used 9px text and its boxes were under 24px tall. Both are now 12px text and 28px tall. The accessibility audit now opens Find in file at every size ([#498](https://github.com/Hankaws/aperture/pull/498)).

## 0.52.0 - 2026-12-17

### Added

- **Rename, refactor and go to definition on a phone.** The editor's TypeScript actions needed a keyboard (F2, Ctrl/⌘+Shift+R, F12, Shift+F12). On a phone, and on any touch screen, a Code actions button now sits by the code: tap a name, then pick Rename symbol, Refactor, Go to definition or Find references. The refactor menu and rename box now fit on small and short screens, stay above a phone's keyboard, and have larger rows to tap. The accessibility audit now checks both at every size, and the new menu on a phone ([#496](https://github.com/Hankaws/aperture/pull/496)).

### Fixed

- **Agent setup steps can be scrolled from the keyboard.** The setup blocks for agents (under Settings → Agents and on the Bots page's Agents tab) scroll sideways on a phone, but the keyboard could not reach them to scroll. Each is now a named region you can tab to. The accessibility audit now also opens a check's result, every Settings tab, sign-in, the editor tour, privacy, terms and the Bots page's other two tabs: 204 page views in all, up from 138. On a test site, a check's result comes from a recorded sample, so the audit needs no GitHub ([#495](https://github.com/Hankaws/aperture/pull/495)).

## 0.51.0 - 2026-12-17

### Added

- **Give the sample team bot a role.** Under "Try a team bot", pick one of the eight roles for Iris (code reviewer, test keeper, reality checker and the rest) and she takes on its focus and gets one more question to answer the way that role works: the reality checker says "needs work" until she sees evidence, the smallest-diff fixer changes three lines and nothing else. Picking a role starts the chat afresh, and "No role" goes back to the four plain questions. Two of Iris's recorded answers now match the sample project's code ([#493](https://github.com/Hankaws/aperture/pull/493)).

## 0.50.9 - 2026-12-17

### Added

- **Visitors can try a team bot too.** Signed out, the Bots page's "What you will see" now has Iris, the sample team bot, in place of the still picture: ask her one of the four suggested questions and she answers from recorded answers, without an account and without anything reaching the server. The accessibility audit now looks at the Bots page as a visitor as well ([#490](https://github.com/Hankaws/aperture/pull/490)).

### Fixed

- **The editor's refactor menu and rename box stay on top.** A type hint shown while the mouse rests on the code could sit over the refactor menu (Ctrl/⌘+Shift+R) or the rename box (F2), hiding an item. Both now open above the editor's hints. The accessibility audit now opens the refactor menu too ([#491](https://github.com/Hankaws/aperture/pull/491)).

## 0.50.8 - 2026-12-16

### Added

- **Start a team bot from a role.** In a bot's profile, and on the card a new bot opens with, "Start from a role" offers eight ways of working: code reviewer, AI-code security auditor, smallest-diff fixer, test keeper, accessibility auditor, technical writer, Git workflow keeper and reality checker. Each sets the bot's focus, which you can change after. They are adapted, much shortened, from agents in The Agency (msitarzewski/agency-agents, MIT), credited in `THIRD_PARTY_NOTICES.md` ([#488](https://github.com/Hankaws/aperture/pull/488)).
- **Try a team bot before connecting GitHub.** Signed in without GitHub, the Bots page now has a sample team bot, Iris, in the real team chat. She answers the four suggested questions from recorded answers on the editor demo's project: what is broken, the open issues, her recent tasks, and a fix for the newest bug. She shows what she checked, as a real bot does. Anything else gets a note that she is a sample. Nothing reaches GitHub or the server, and the chat is kept in this browser only ([#408](https://github.com/Hankaws/aperture/pull/408)).

### Fixed

- **The accessibility audit covers more of the site, and found three things.** It now also checks pricing, the changelog, /proof, the scoreboard, the benchmark and security, and opens the editor's Open project menu, command palette and rename box. It found that the editor's Open project menu was cut off by the file tree, showing only part of its first item; it now opens whole, from its button. The command palette ran off the bottom of a phone held sideways; it now scrolls inside the window. And the changelog's "Changed" and "Fixed" labels were 11px; they are 12px now ([#408](https://github.com/Hankaws/aperture/pull/408)).
- **Join waitlist no longer shows a checkout error.** On the pricing page, clicking Join waitlist on Pro or Team said you're on the list and, beside it, "Paid plans are not available on this deployment yet." It now only confirms the waitlist ([#430](https://github.com/Hankaws/aperture/pull/430)).

### Changed

- **Cleaner conversation surfaces.** The landing hero no longer uses a radial accent glow. User messages in both bot chats use a neutral elevated background and simpler rounding. The composer focus state is a subtle border instead of a ring ([#409](https://github.com/Hankaws/aperture/pull/409)).
- **Empty Composer upgrade.** The concrete check example is now an elevated note, and suggestions use elevated cards with clearer spacing and hover ([#432](https://github.com/Hankaws/aperture/pull/432)).
- **Waitlist wording.** The Pro and Team button confirms you are on the list and that we will reach out when they open ([#416](https://github.com/Hankaws/aperture/pull/416)).
- **Quieter surfaces.** Question cards, the running indicator, and the catch demo pressed state use elevated surfaces instead of accent tints ([#417](https://github.com/Hankaws/aperture/pull/417)).
- **More quieter surfaces.** Pull-check badge, bot team badge and card, and rule picker use elevated surfaces ([#418](https://github.com/Hankaws/aperture/pull/418)).
- **Chat chrome quieter.** Attach chips, bot chat cards, chat page selection, and private chat icons use elevated surfaces ([#419](https://github.com/Hankaws/aperture/pull/419)).
- **Activity and console quieter.** Activity feed and bot console status tones, plus the remaining design pane state, use elevated surfaces ([#420](https://github.com/Hankaws/aperture/pull/420)).
- **Bot avatar quieter.** The bot avatar uses an elevated surface and neutral ring ([#426](https://github.com/Hankaws/aperture/pull/426)).
- **Open project dialog.** Uses an elevated surface for consistency ([#427](https://github.com/Hankaws/aperture/pull/427)).
- **More dialogs elevated.** Open project, agent board, and PR checks dialogs use elevated surfaces ([#429](https://github.com/Hankaws/aperture/pull/429)).
- **Pro and Team are a waitlist.** While checkout is closed the cards still show what you get, and the button joins the list instead of saying only Coming soon ([#413](https://github.com/Hankaws/aperture/pull/413)).
- **One click to your own repo.** The empty Composer has an Open a GitHub repo button next to the demo. It stands out with a clearer border ([#413](https://github.com/Hankaws/aperture/pull/413)).
- **A concrete check, higher.** The landing and the empty Composer say a test that was already failing is marked as such, not blamed on the change ([#413](https://github.com/Hankaws/aperture/pull/413)).
- **First-run guide.** Uses an elevated surface instead of an accent tint ([#414](https://github.com/Hankaws/aperture/pull/414)).
- **Layout polish.** Preview toggle and dialogs use elevated surfaces with quieter active states ([#411](https://github.com/Hankaws/aperture/pull/411)).
- **Quieter notes.** Agent panel, check results, and search panel notes and toggles use elevated surfaces instead of accent tints ([#412](https://github.com/Hankaws/aperture/pull/412)).

- **The conversation is the words.** On the first screen there is no glow behind the headline. In a chat, what you wrote is one quiet block and the reply is the text, not a face on every turn. The message field brightens its edge when you are in it, instead of a coloured ring ([#410](https://github.com/Hankaws/aperture/pull/410)).
- **Chat and composer polish.** User messages use consistent rounded corners. The send button dims when there is nothing to send. Empty Composer actions use a clearer card style ([#410](https://github.com/Hankaws/aperture/pull/410)).
- **Broader design consistency.** Agent board cards use elevated surfaces with quieter hover. Check rows have clearer spacing. Hero input focus is subtler ([#410](https://github.com/Hankaws/aperture/pull/410)).
- **More surfaces.** Design inspector inputs and the sidebar New chat button use the same quieter focus and elevated treatment ([#410](https://github.com/Hankaws/aperture/pull/410)).
- **Pricing, bot steps, and file tree.** Featured pricing card and bot how-it-works cards use elevated surfaces. File tree rows have clearer active and hover states ([#410](https://github.com/Hankaws/aperture/pull/410)).
- **Remaining corners.** Command palette uses an elevated surface. Design pane select and staged toggle use the quieter focus and elevated treatment ([#410](https://github.com/Hankaws/aperture/pull/410)).

### Fixed

- **Google and X sign-in survives a slow provider screen.** Better Auth kept the sign-in's state in the database but checked it against a cookie that lasts 5 minutes, so leaving the Google or X screen open longer ended in a bare `state_mismatch` error. The state now lives in one encrypted cookie that lasts the full 10 minutes, and it is still checked on return: a missing, altered, forged or older state is refused and no account is made. A sign-in that does run out now comes back to the sign-in page, which says it took too long or was started in another tab, instead of Better Auth's error page ([#428](https://github.com/Hankaws/aperture/pull/428)).

## 0.50.7 - 2026-12-13

### Changed

- **More in the chat box's + menu.** It can now quote the selected text, in your bot's chat and the team bots' chats; your bot's chat also takes ⌘/Ctrl+L now, as the team chats did. It can paste a screenshot from the clipboard, and start a new chat in your bot's chat. In the editor, the open file's problems are a chip of their own, so you can send the file without them. On a short screen the menu stays over the conversation ([#406](https://github.com/Hankaws/aperture/pull/406)).

### Fixed

- **The accessibility audit opens the menus, and found five things.** `npm run audit:a11y` now opens the site search, the Pages menu, the chat's + menu, the account menu and Composer's mode and + menus. It checks what is inside each one, and that each opens on screen, closes on Escape and gives focus back to its button. It found that Composer's menus ran off the right edge and, on a short screen, under the panel's header; they now stay inside the panel and scroll. The account menu stayed open on Escape and on a click elsewhere, and the Pages menu left focus nowhere after Escape. The site search's results had no name and held links that Tab could reach; they are now plain options that act on a click or Enter. And the crew and quick actions sat inside Composer's + menu as if they were menu items ([#406](https://github.com/Hankaws/aperture/pull/406)).
- **The team bots' chats are in the accessibility audit, and their errors read as sentences.** The audit now covers the Bots page and a team bot's chat with its + menu. Since a real team bot needs GitHub, a test site serves the real chat with a made-up bot; a deployed site never serves it. Trying it found that a request the server turned down showed its raw input check as JSON. It now says so in one plain line ([#406](https://github.com/Hankaws/aperture/pull/406)).

## 0.50.6 - 2026-12-12

### Changed

- **The team bots' chats match your own bot's chat.** On the Bot page, an answer that fails is a plain notice with Open Settings and Try again as buttons instead of a red bubble, and the conversation fades under the message box ([#403](https://github.com/Hankaws/aperture/pull/403)).
- **A + menu in the chat box.** In your bot's chat and the team bots' chats, the paperclip is now a +: it adds pictures or files, takes a photo on a phone, and in the editor switches sending the open file, which shows as a chip in the box that you can close. Arrow keys move through it and Escape closes it ([#404](https://github.com/Hankaws/aperture/pull/404)).

### Fixed

- **The accessibility audit runs in CI, and found one thing.** A new check runs `npm run audit:a11y` against the production build on every pull request. Run that way, it found that with no model set up, the editor's "add your key" line linked to Settings by colour alone; the link is underlined now ([#403](https://github.com/Hankaws/aperture/pull/403)).
- **The editor works on a phone held sideways.** On a short or narrow screen the editor now opens with the sidebar folded, so Composer has room for its buttons and "Try the demo" can be pressed; the button still opens the sidebar, and the choice isn't saved. The accessibility audit now fails if "Try the demo" can't be clicked at any size ([#404](https://github.com/Hankaws/aperture/pull/404)).
- **Your chat list on a short screen.** With the window only about 375px tall, the sidebar squeezed the chat list's note into a sliver that scrolled where no key could reach; it keeps room for it now ([#404](https://github.com/Hankaws/aperture/pull/404)).

## 0.50.5 - 2026-12-12

### Changed

- **A calmer chat, a one-row sidebar foot, and a tidier Settings, after a look at how Claude, ChatGPT, Grok, Linear and Figma lay out their apps.** In a conversation, "Get set up" is one line with the next step (the full card stays on the empty chat); an answer that fails is a plain notice with Open Settings and Try again as buttons instead of a red bubble; and the conversation fades under the docked message box. The sidebar's foot is one row: Settings, About and the theme as icons, and your avatar. Settings' Appearance card is full width, and Delete account is under Plan instead of under every tab ([#401](https://github.com/Hankaws/aperture/pull/401)).

### Fixed

- **The account menu opens fully in a folded or short sidebar and in the phone menu.** Since the sidebar scrolls on short screens, it cut off the avatar's menu when folded. The menu is now placed from the avatar, outside the sidebar, and opens where it can be seen ([#401](https://github.com/Hankaws/aperture/pull/401)).

## 0.50.4 - 2026-12-12

### Added

- **`npm run audit:a11y`: the accessibility audit as one command.** It opens the home page, /check, /chat, Settings, the docs and the editor (with the demo), in the dark and light themes on a laptop, a phone and a phone on its side, and fails any page view that breaks WCAG 2.2 AA as axe checks it, shows text under 12px, has an icon or status dot under 3:1, or scrolls sideways. All 36 page views pass today ([#399](https://github.com/Hankaws/aperture/pull/399)).
- **The home page offers your recent checks.** Under the home page's check box, someone who has checked pull requests in this browser sees the latest two under "Check again", each a tap from its result, with "All" leading to the rest on Check a PR. Someone who has not still sees "See one an agent got wrong" ([#399](https://github.com/Hankaws/aperture/pull/399)).
- **A re-check on /check says which checks changed.** Under "Since your last check", each check whose result moved is listed: "Types: was red, now passed", "Tests: was passed, now red". The same count of reds from different checks now reads "still 1 red, but not from the same checks" instead of "Same as your last check". Recent checks keep each check's result to compare; ones kept before this compare on the verdict as before ([#399](https://github.com/Hankaws/aperture/pull/399)).

### Fixed

- **`npm run release:publish` builds to be safe when GitHub's file list is cut short.** GitHub lists at most 300 changed files between two commits. When an action was last built further back than that, "none of the files it bundles changed" could come from part of the change, and a needed rebuild could be skipped. The plan now builds such an action and says why ([#398](https://github.com/Hankaws/aperture/pull/398)).

## 0.50.3 - 2026-12-12

### Added

- **The shared /check picture says how a re-check moved.** When a pull request this browser checked before has moved since, the picture you save or share says so under the verdict, in green or red ("Was 2 red yesterday, now nothing red"), and so does the text that goes with it. A re-check where nothing moved leaves the picture as it was ([#396](https://github.com/Hankaws/aperture/pull/396)).

### Fixed

- **The editor's small text is 12px.** Labels, counts, badges, the status bar, the find panel and the selection chips in the editor were 10 to 11px; they are now 12px, the smallest size used elsewhere on the site, and so are the few left on the Bot page, the chat bubbles and the benchmark. The line under Composer's box now wraps instead of cutting off "no cost". The home page's picture of the editor keeps its small text, and the inline type hints and +/− marks inside the code stay smaller than the code ([#396](https://github.com/Hankaws/aperture/pull/396)).
- **`npm run release:publish` works when the actions were last built several releases back.** The comparison it reads from GitHub to see whether Agent Check or Aperture Bot need a rebuild could pass a megabyte, more than the script accepted, and it stopped with "GitHub refused …" and no reason. It now asks GitHub only for the file names, accepts a larger answer, and says why when a read fails ([#395](https://github.com/Hankaws/aperture/pull/395)).

## 0.50.2 - 2026-12-11

### Added

- **Export a team bot's chat too.** On the Bot page, each bot's chat has the same Export as your own bot's: copy the conversation as Markdown, or save it as a file named after the bot ("chat-with-iris-…md") ([#392](https://github.com/Hankaws/aperture/pull/392)).
- **/check remembers your recent checks.** Under the box, "Your recent checks" lists the last six pull requests you checked in this browser, newest first, each with its title and a dot for how it went; one tap checks it again. A pull request checked again moves to the top. Kept in this browser only, with Clear to empty it ([#392](https://github.com/Hankaws/aperture/pull/392)).
- **/check says what changed since you last checked.** Check a pull request this browser checked before and a line under the verdict says how it moved: "Since your last check yesterday: was 2 red, now nothing red" in green when it got better, in red when it got worse, or "Same as your last check" when nothing moved, and it mentions a new title. Screen readers hear it with the verdict ([#393](https://github.com/Hankaws/aperture/pull/393)).

### Fixed

- **Easier to use by keyboard, on small text and on short screens.** An accessibility pass over the home page, /check, /chat, Settings and the docs, at desktop, phone and phone-on-its-side sizes in light and dark: a "Skip to content" link is the first thing Tab reaches on every page; the link boxes on /check and the home page, and the search box, now show the focus ring; code blocks in the docs can be scrolled by keyboard; /chat has a page heading; the sidebar's "Recent" and "Today" labels are 12px instead of 11px; and the phone header's logo is a bigger target. On a short screen (a phone on its side), the sidebar now scrolls instead of its chat list covering Settings, and /chat no longer scrolls the whole page away from the message box ([#393](https://github.com/Hankaws/aperture/pull/393)).

## 0.50.1 - 2026-12-11

### Added

- **A red file in "What changed" opens at its line.** When a check names a line in a file ("src/cart.ts: TS2554 at line 3", "deploy.yml: adds a GitHub token at line 5"), the file's link opens the pull request's diff at that line, on /check and in Agent Check's comment; a red check's line comes before one worth a look. /check's tooltip says the line too. A deleted file opens at its top ([#390](https://github.com/Hankaws/aperture/pull/390)).
- **Export a chat with your bot.** In a chat's header, Export copies the conversation as Markdown or saves it as a file named after the chat: each message and answer as written, the files a message came with, what the bot looked at, and the tasks it suggested (with the pull request each became). Only the version on screen goes in, and it says when earlier versions were left out ([#390](https://github.com/Hankaws/aperture/pull/390)).

## 0.50.0 - 2026-12-11

### Added

- **Share a /check result's picture from a phone, and see it first.** "Share this check" now shows the picture before you save it, and where the device can share a file (phones, mostly) Share image opens its share sheet with the picture and a line saying how it went, with the link. Save as image and Copy image stay; on a computer, Share image does not show. The picture is drawn once, when the result shows ([#388](https://github.com/Hankaws/aperture/pull/388)).
- **Appearance on the Settings page.** Settings has an Appearance tab with the theme, the accent and the density, the same choices as ⌘K and the phone menu, on any screen. They are kept in this browser ([#388](https://github.com/Hankaws/aperture/pull/388)).
- **Each file in "What changed" opens its change.** On /check, a file's chip opens the pull request's Files tab at that file, in a new tab. In Agent Check's comment, each file name is a link to the same place (on GitHub Enterprise, its own address); the comment's links reach pull requests once Agent Check is next built ([#388](https://github.com/Hankaws/aperture/pull/388)).
- **`npm run release:publish` publishes a merged release in one command.** It shows what it will do and asks first: the GitHub release with its notes, a build of Agent Check and of Aperture Bot when the release changed what they bundle (numbered after their newest release), and the npm tag when Agent Check's package has a new version. What is done already is skipped, so running it again finishes a release that stopped halfway; `--dry-run` only shows the plan. It replaces the link, the two workflow commands and the tag that each release took by hand ([#387](https://github.com/Hankaws/aperture/pull/387)).

## 0.49.1 - 2026-12-11

### Added

- **Theme, accent and density in the phone menu.** On a narrow screen the search that offers them is not in the bar, so only Dark could be switched there. The Menu now ends with Appearance: the theme as a list, the accent as swatches in the colours the current theme draws them (the theme's own is a dot in a dashed ring, as it is often one of the others), and Compact or Comfortable. Each is kept as soon as it is picked ([#385](https://github.com/Hankaws/aperture/pull/385)).
- **Save a /check result as an image.** Under "Share this check", Save as image makes a 1200×630 picture of the result to attach to a post or a chat: the pull request and who wrote it, the verdict on its colour, the checks, a square for each changed file (red first), and the link to read it in full. Copy image puts it on the clipboard where the browser allows. A link to /check still previews with the site's one picture, as the host gives every page the same one; this is the picture of the result itself ([#385](https://github.com/Hankaws/aperture/pull/385)).

### Fixed

- **"What changed" is in Agent Check's comment on the pull request, as 0.49.0 said.** 0.49.0 drew it only on the run's summary page (under "Everything it found"); the comment itself still ended at the table. It now sits under the table in the comment too, folded, and open when a file is red or worth a look ([#385](https://github.com/Hankaws/aperture/pull/385)).

## 0.49.0 - 2026-12-10

### Added

- **Agent Check's comment draws what changed.** Under its table, the comment on a pull request now has the same picture as /check: the changed files by folder, 🔴 by one a red check names, 🟡 by one worth a look, with the lines each gained and lost and whether it is new or deleted. It is a folded section, open when something is flagged, and draws up to 40 files ([#383](https://github.com/Hankaws/aperture/pull/383)).
- **Pick an accent colour.** Next to the themes in the search (⌘K) and the editor's palette, "Accent" sets the colour of links, focus rings and highlights: the theme's own, blue, green, violet, orange or pink. It is kept like the theme and drawn before the page paints. Each has its own shade in the light and high-contrast themes, so text in it clears 4.5:1 (7:1 in high contrast) on every surface, even on its own tint ([#383](https://github.com/Hankaws/aperture/pull/383)).
- **Copy a team bot.** A bot's profile on the Bot page has Make a copy: a new bot with its face, how it works, its model and its rule, named after it with the next free number ("Iris 2") and on a repository none of your bots has yet, as Grok Bot copies a bot. It starts with no memory and no chat; change anything before you make it ([#382](https://github.com/Hankaws/aperture/pull/382)).
- **/check draws what changed.** Above the checks, a result now shows the pull request's files by folder, each with a dot for what the checks found in it (red, worth a look, or nothing) and the lines it gained and lost, and whether it is new, deleted or renamed. A file is red or amber when a check that is red or worth a look names it; hover one to see which. Up to 40 files are drawn, as Greptile draws a change ([#382](https://github.com/Hankaws/aperture/pull/382)).

## 0.48.9 - 2026-12-10

### Added

- **Edit a message in your bot's chat and ask again from there.** Each of your messages has Edit (on hover, or always on a touch screen). Change it and send, and the conversation goes back to it: what came after is put aside, here and on the account, and it is answered afresh, as an edited message is in Grok or ChatGPT. The box says how many messages are put aside before you send; Enter sends, Shift+Enter adds a line, Escape leaves it as it was. Pictures or files the message came with are not sent again, and it says so ([#379](https://github.com/Hankaws/aperture/pull/379)).
- **Earlier versions are kept when you edit or regenerate, and "‹ 1 / 2 ›" goes back to them.** An edited message, or an answer written again, used to replace what was there. Now what it replaced is kept as a version: on the message or answer, arrows show the one before or after, each with the conversation that followed it then, as Grok and ChatGPT do. Up to five versions are kept at each point, on the account as well as in the browser; a version kept inside another keeps no versions of its own. An answer written again that fails leaves the arrows on its error, so the earlier answer is one click away ([#380](https://github.com/Hankaws/aperture/pull/380)).
- **Team bots' chats on the Bot page have Edit and the earlier versions too**, as your own bot's chat does: edit one of your messages to ask the bot again from there, with what came after kept as an earlier version. A task report the edit puts aside is not said again ([#380](https://github.com/Hankaws/aperture/pull/380)).

### Changed

- **/proof's re-check is with v0.48.8's checks.** The same 137 pull requests, checked again on 10 December: 124 checked (117 with v0.48.4), as none is over the new read limit. 12 red, and all 12 read as right: OpenHands' false red is gone (#370), and renda-sua#871, one the old limit left out, is red for a spec reading `next.lines`, which its type says may be undefined, as the project's own strict spec tsconfig reports, though its CI type-checks only the app. 9 could not be run, one more than before as another repository has gone private ([#380](https://github.com/Hankaws/aperture/pull/380)).

### Fixed

- **/check offers a way past GitHub's hourly limit, instead of only "Try again later".** When GitHub stops serving a pull request's diff and the limit used up is the one every visitor shares (no token, or the site's own read token), /check now offers Connect with GitHub: the check reads with the visitor's own account, and they come back to the same pull request, where it runs again. Someone not signed in signs in first and lands on that same check, as sign-in now keeps the pull request a /check page was on. Back from GitHub, /check says how it went, once: connected, cancelled, failed, or not set up on the site, with where a token can be pasted instead. When it is the visitor's own account whose limit is used up, it says so ([#379](https://github.com/Hankaws/aperture/pull/379)).

## 0.48.8 - 2026-12-10

### Added

- **A high-contrast dark theme.** "Dark (high contrast)" sits beside Dark (cool), Dark (warm) and Light, in ⌘K (search "contrast" or "accessibility") and in the editor's palette. Pages are black, text is white or near it, and edges are drawn bright: every text colour clears 7:1 (WCAG AAA) on every surface, borders clear 3:1, and the editor follows. A test reads the theme's colours from the stylesheet and holds them to those ratios ([#376](https://github.com/Hankaws/aperture/pull/376)).

### Fixed

- **A monorepo app's own path aliases resolve in Types.** When an app's `tsconfig.json` maps `"@/*": ["./*"]` with no `baseUrl`, `./` is the app's folder, as `tsc` knows from where it read the file. Agent Check passed the options to the compiler without that folder, so the alias led from the repository's root to nothing, every `@/…` import was taken for a package not installed, and what it gave was `any`: a type error through one was missed (Types was clear), and others were amber as "through "@/lib/cmo/jobs/price-card", which is not installed" (opencmo, where all 20 of those go). The alias now resolves from the tsconfig's folder. One that really leads to no file says so: "a path alias in the tsconfig that does not resolve to a file here" ([#377](https://github.com/Hankaws/aperture/pull/377)).
- **The editor's title bar no longer overlaps itself.** Between about 800 and 1,400 pixels wide, the buttons on the right (Ask Aperture Bot and the panel toggles) were wider than their column and spilled left over the file search, hiding its shortcut. The column now grows to fit them; the search stays centred where there is room ([#376](https://github.com/Hankaws/aperture/pull/376)).
- **The home page headline is two lines, as written.** It was sized for a wider box than it has, so "checks" fell onto a line of its own on a laptop, and wide screens got four lines. It now fits its two lines from 640 pixels up ([#376](https://github.com/Hankaws/aperture/pull/376)).
- **Links in running text are underlined.** On /docs, the home page's apply section and the model-keys note, links were the same colour as the text and underlined only on hover, so on a phone "See the checks" or "Ask it" did not look like links at all ([#376](https://github.com/Hankaws/aperture/pull/376)).
- **/check's examples stack on a phone**, one per row under "Or see one:", instead of wrapping around the label ([#376](https://github.com/Hankaws/aperture/pull/376)).
- **The scoreboard writes big numbers with commas**: "5 of 1,726", as the totals above it already did ([#376](https://github.com/Hankaws/aperture/pull/376)).

## 0.48.7 - 2026-12-09

### Added

- **⌘K runs things, not only pages.** The site's search (⌘K or Ctrl+K) jumped to pages only. Paste a pull request's link, or `owner/repo#12`, and its first result is "Check owner/repo#12", which opens the checker on it. It also sets the theme (Dark (cool), Dark (warm), Light, Match system) and the density, saying which is in use, and starts a chat with your bot. A result whose name holds every word typed comes first: "light" is Theme: Light ([#374](https://github.com/Hankaws/aperture/pull/374)).

### Changed

- **Agent Check reads repositories up to 20,000 files and 200 MB, up from 5,000 and 50 MB.** Eight of /proof's 137 pull requests were "not checked" for size. Measured on all eight with no limit, each read in 16 to 83 seconds, with at most 500 MB where the compiler did not run (its own limit of 3,000 files is unchanged) and 2.4 GB where it did, well within a GitHub runner. All eight are now checked: seven clear, and renda-sua#871 red for a `'next.lines' is possibly 'undefined'` in a spec file its strict tsconfig would report. `/benchmark` shows the new limits ([#374](https://github.com/Hankaws/aperture/pull/374)).

### Fixed

- **An alias the tsconfig inherits, or one without a `*`, resolves in Imports.** Imports read `paths` only from the nearest `tsconfig.json`, and only in their `prefix/*` form. An Nx app's `tsconfig.json` extends `../../tsconfig.base.json`, where its aliases are, and `"@core/shared/gql": ["libs/shared/gql/src"]` has no `*`, so JesusFilm's `import { graphql } from "@core/shared/gql"` was red as "not in package.json". Imports now follows `extends` through the project's own tsconfig files (one from a package is skipped), takes `paths` and `baseUrl` from the nearest that sets them, as TypeScript does, reads aliases without a wildcard, and tries the longest prefix first ([#374](https://github.com/Hankaws/aperture/pull/374)).

## 0.48.6 - 2026-12-09

### Added

- **A repository over the read limit is checked from the package the change is in.** Agent Check reads at most 5,000 files and 50 MB, so a pull request in a big monorepo was "not checked" at all. When every file a change touches is inside one package (the deepest folder with its own `package.json`) and that package is within the limits, it is now checked from there, as `working-directory` would, and the report says so: "Checked from packages/app/, the package this change is in." A change that also reaches outside it (a root lockfile, a workflow, a second package) is still not checked, as those files would go unread ([#372](https://github.com/Hankaws/aperture/pull/372)).

### Fixed

- **A glob in a test file no longer reads as removed tests.** To count a test file's tests, Agent Check took its comments out with a pattern that did not know strings, so a `/*` inside one, such as `workspaces: ["packages/*"]` or `"src/**/*.ts"`, began a "comment" that ran to the next `*/` and hid every test in between: Tests was red with "removes 1 test" on a change that added one. Comments are now found by reading the file in order, past strings, templates and regular expressions; a test that is really commented out still counts as removed ([#372](https://github.com/Hankaws/aperture/pull/372)).
- **/proof stops linking to csorianoai/nadakki-dashboard#1367**, which is no longer public. Its row stays, as it was measured ([#372](https://github.com/Hankaws/aperture/pull/372)).

## 0.48.5 - 2026-12-09

### Changed

- **/proof's re-check is of v0.48.4, and reaches 7 more pull requests.** It fetched 400 commits of each repository, which left 12 with no base. Fetched deeper, 7 of them are checked now, and why each of the other 8 cannot be run is on the page: 3 closed pull requests whose branch is not known, 2 repositories no longer public, 2 with no history in common with the default branch, and 1 that did not finish in 30 minutes. 12 red of 117 checked: 11 right, and OpenHands, an alias to a file its build writes, a false red that this pull request makes amber. The two Prisma reds join the false reds fixed before the run. A red can now be read as a false red ([#370](https://github.com/Hankaws/aperture/pull/370)).

### Fixed

- **A generated file the `.gitignore` leaves out is amber in Types too, not only in Imports.** Prisma 7, and Prisma 6 with a custom `output`, write the client into the project, such as `src/generated/prisma`, and the `.gitignore` leaves it out. Since #366 Imports did not count such an import red, but Types still did: "Cannot find module './generated/prisma/client'", and every query result from it an implicit `any`. A missing file that a `.gitignore` leaves out, or that is in a build's or a code generator's output folder, is now amber in Types, and so is a value traced to it from any file (`prisma`, made in `db.ts`): "(through "./generated/prisma/client", which a build or a setup step makes: .gitignore leaves out "/src/generated/prisma")". An import through a tsconfig alias counts too, as does a `.gitignore` entry that names the file with the extension the import leaves off: OpenHands' `#/i18n/declaration` is `src/i18n/declaration.ts`, which `make build` writes, and was red in Imports. A missing file nothing makes stays red ([#370](https://github.com/Hankaws/aperture/pull/370)).

## 0.48.4 - 2026-12-08

### Added

- **/proof shows the static checks run again with v0.48.3.** The page's measurement is of v0.38.0, with tests. A new section beside it, kept apart, has the same 137 pull requests checked again with v0.48.3 (Agent Check v1.21), tests off: 13 red of 115 checked. Each red is read: 11 are right, and 2 come from how it was measured (a Prisma client never generated, as install scripts were off). It also lists the three false reds #366 fixed, and why 15 could not be run. Sweily-fr/NewbiV2 is no longer public, so /proof stops linking to it ([#368](https://github.com/Hankaws/aperture/pull/368)).

### Changed

- **An undeclared import says how pnpm and Yarn install it, not only npm.** #364's note read only npm's lockfile. `pnpm-lock.yaml` and `yarn.lock` are read now, with `.npmrc`, `pnpm-workspace.yaml` and `.yarnrc.yml`, and the note says what each does. pnpm keeps a package's dependencies to it, so `"expo" depends on it, but pnpm installs it only for "expo", so this import cannot find it`; Yarn's Plug'n'Play the same. Yarn 1, a hoisted pnpm (`node-linker=hoisted`, `shamefully-hoist`) or Yarn set to `nodeLinker: node-modules` put it at the top, so `It runs only because "expo" depends on it`, as with npm. Where it cannot be told (a hoist pattern of the project's own, two versions in a yarn.lock) nothing is added. The import stays red either way ([#368](https://github.com/Hankaws/aperture/pull/368)).

### Fixed

- **A Prisma client nobody generated is amber, and says to run `prisma generate`.** `@prisma/client`'s types are `export * from '.prisma/client/default'`, which only `prisma generate` writes. Where it had not run, every model was missing and every query result `any`, so bynder's `subscriptions.map((sub) => …)` and planning-hcr's `import { type Shift } from "@prisma/client"` were red, though both are right once the client is generated. An installed package whose types re-export code that is not there now counts as untyped: "has no exported member" from it, and an `unknown` or implicit `any` traced to it, are amber with "(through "@prisma/client", whose generated types are not there: run "prisma generate" before the check)". The trace now follows a name imported from a project file to where it is declared (`prisma` from `db.server.ts`), and covers a callback's implicit `any` as well as `unknown`, for a package not installed too. Generated, the client's own types judge the code as before ([#368](https://github.com/Hankaws/aperture/pull/368)).

## 0.48.3 - 2026-12-08

### Fixed

- **A test runner's typed globals are the project's own.** Agent Check declares `describe`, `vi`, `jest` and the like as `any` for projects without their types. mystme's tsconfig loads `vitest/globals`, which types `vi`, but Agent Check's `any` won, so `vi.fn<(code: string) => Promise<Link>>()` was red with "untyped function calls may not accept type arguments", which its own `tsc` does not say. A global the project's own types declare (in a script, or in a `declare global`) is now left to them, and a wrong use of it is red by their types ([#366](https://github.com/Hankaws/aperture/pull/366)).
- **An import of a file the `.gitignore` leaves out is amber.** vibeweb's `hosting/worker.mjs` imports `./.open-next/worker.js`, which its build makes and its `.gitignore` leaves out, and Imports was red with "does not exist in the project". The import now reads "is not in the repository: .gitignore leaves out ".open-next", so something must make it first (a build or a setup step)", amber and worth a look. A missing file no `.gitignore` leaves out, or one a `!` line puts back, stays red ([#366](https://github.com/Hankaws/aperture/pull/366)).
- **A Vite package nobody installed knows `import.meta.env`.** LexCraft's `app/` declares `vite` and its tsconfig loads `vite/client`, but nothing was installed, so `import.meta.env.BASE_URL` was red with "Property 'env' does not exist on type 'ImportMeta'". For a package that declares `vite` and is not installed, Agent Check and the editor now declare what Vite's own types do, loosely: `import.meta.env` with `BASE_URL`, `MODE`, `DEV`, `PROD` and `SSR`, `import.meta.glob` and `import.meta.hot`. A project's own `interface ImportMetaEnv` still types its variables, and a package without Vite stays red ([#366](https://github.com/Hankaws/aperture/pull/366)).

## 0.48.2 - 2026-12-08

### Fixed

- **An undeclared import that runs only through another package says so.** birdgo's app imports `@expo/vector-icons` without listing it in `package.json`; on Expo 51 to 54, `expo` depends on it, so `npm ci` installs it and the app runs, which made the red Imports row look wrong. It stays red, since Expo 58 dropped the icons and a stricter install leaves such a package out, but when the project's npm lockfile installs the package where the import looks because a declared package depends on it, the finding now says so and what to do: `It runs only because "expo" depends on it, so add it to package.json`. pnpm and Yarn lockfiles are not read yet ([#364](https://github.com/Hankaws/aperture/pull/364)).
- **A value typed `unknown` only because its package is not installed is amber, not red.** Without a package's types every value it gives is `any`, and TypeScript turns some of those into `unknown`: `Object.values(anyValue)` is `unknown[]`. So birdgo's `Math.min(...Object.values(fled))`, right with React's types, was red when React was not installed, because `fled` came from `useState`. When an error is about a value typed `unknown` and the line takes that value from a package that is not installed (a name imported from it, a variable it set, or a callback handed to it), Types is amber and names the package. Other `unknown` errors stay red: a `catch (e) { e.message }` in the same file is still an error ([#363](https://github.com/Hankaws/aperture/pull/363)).

## 0.48.1 - 2026-12-08

### Fixed

- **Aperture Bot checks a project on TypeScript 6 or 7 with TypeScript 6.0, as Agent Check does.** 0.48.0 gave Agent Check a second compiler but not the Bot, so the Bot's own Agent Check run still went red on what TypeScript 6 allows (akina's `for (const el of document.querySelectorAll(...))`). The Bot's bundle now carries TypeScript 6.0 beside it too, and its questions about the code (where a name is used, renames) use the compiler its checks use. Its bundle grows by 13 MB, read only for a project on 6 or 7. The step that copies both compilers beside a bundle is shared by the two builds ([#361](https://github.com/Hankaws/aperture/pull/361)).

## 0.48.0 - 2026-12-07

### Added

- **`/api/health` says whether a deployment is whole.** It answers whether the database can be reached, whether every migration the build ships has run there (naming any that has not), and the version and commit deployed: 200 when all is well, 503 with the problems in words when not. After 0.47.0 nobody could see from CI whether its new `rate_limit_counts` table reached the live database; the release steps now end with opening this page, and the launch smoke checks it, against the live site too. It reads the database at most once every 30 seconds per server copy ([#359](https://github.com/Hankaws/aperture/pull/359)).

### Fixed

- **An uninstalled React Native package knows `__DEV__`.** A monorepo package nobody installed is checked loosely, without its packages' types; for a React Native app that left React Native's own globals undeclared, so birdgo's `mobile/` was red on every `__DEV__`. When the package (or the nearest `package.json` above the file) declares `react-native` or `expo`, `__DEV__` and `ErrorUtils` are now declared for it. Anywhere else `__DEV__` is still an error, and a typo of it still says "Did you mean `__DEV__`?" ([#359](https://github.com/Hankaws/aperture/pull/359)).
- **Agent Check checks a project on TypeScript 6 or 7 with TypeScript 6.0.** It bundled only 5.9, so a project on 6 went red on what 6 allows: akina's dashboard, whose own `tsc` passes, failed on `for (const el of document.querySelectorAll(...))`, because 6.0's DOM library makes `NodeListOf` iterable and 5.9's keeps that in `DOM.Iterable`. Types now uses the TypeScript the project installs, or else the highest a `package.json` asks for: 6.0.3 from 6 up, 5.9 otherwise, and says when it used 6.0. TypeScript 7 is the native compiler, with no JavaScript API to bundle; 6.0 bridges to it with 7.0's defaults and libraries. TypeScript 6.0 sits beside the bundle and is read only when a project needs it; the npm package grows from 11 MB to 24 MB unpacked (4 MB to download). Aperture Bot still checks with 5.9 ([#359](https://github.com/Hankaws/aperture/pull/359)).
- **Publishing a release no longer leaves a red Release check.** The check runs the moment a release is published, before Agent Check and Aperture Bot can have been rebuilt from it, so it failed on every release; it did on 0.47.0. An action not yet rebuilt now only warns for the first six hours after the release, and says when it will fail; the daily run fails as before once that has passed. A tag in the wrong place or `v1` left behind still fails at once ([#357](https://github.com/Hankaws/aperture/pull/357)).

## 0.47.0 - 2026-12-07

### Changed

- **Rate limits hold across server copies.** Each limit (Composer sends, saves, bot refreshes, checks from an agent, Tab suggestions and the rest) was counted in memory on each server copy, so a loop that landed on several copies got the limit once per copy. Calls are now also counted in the database every copy shares (a new `rate_limit_counts` table, one row per key and minute, old rows deleted as calls come in), over a sliding minute, so a burst right after a full minute is still held. This copy's own count is checked first and refuses a loop without a database round trip; if the database cannot be reached, the call goes on, held by that count. The deployment sandbox check now starts at most one billed sandbox every ten minutes across all copies, not one per copy; another copy answers 429 ([#355](https://github.com/Hankaws/aperture/pull/355)).

### Fixed

- **A test-only import mistake now says what to change.** A module the tests reach that imported `@/` died with a bare-node module error from whichever test hit it first; `npm test` now names the module and the relative path to use ([#352](https://github.com/Hankaws/aperture/pull/352)).
- **Agent Check reads a Vite project's real tsconfig.** `npm create vite` makes a `tsconfig.json` that lists no files and only points at `tsconfig.app.json` and `tsconfig.node.json`. Types read that empty config, missed `vite/client`, and went red on every `import.meta.env`. Each file is now checked with the referenced config that includes it, the way an editor does ([#355](https://github.com/Hankaws/aperture/pull/355)).
- **Agent Check checks a monorepo package with its own tsconfig and node_modules.** A file in `packages/web/` was checked with the root tsconfig and the root's installed packages, so a package with stricter settings, or with dependencies only it installs, got wrong results either way. Each file now uses the nearest tsconfig above it and its package's own install. A package nobody installed is checked loosely rather than red for its dependencies' types; on a re-measure of 122 pull requests this removed 80 false errors on one and turned a pnpm monorepo green ([#355](https://github.com/Hankaws/aperture/pull/355)).

## 0.46.0 - 2026-12-06

### Changed

- **/bot says how it works first.** The page now goes from the heading straight to How it works, then to signing in or setting up, and ends with the steps for adding the bot to a repo by hand (the workflow file). Before, a visitor met the sign-in card and the YAML steps before the three-step explanation. The end-to-end run checks the order, and that the page does not scroll sideways on a phone ([#349](https://github.com/Hankaws/aperture/pull/349)).
- **The agent's steps read as sentences.** A step in Composer's trace said `read file · src/store.ts 0ms`. It now says `Read src/store.ts`, `Searched files for “listTasks”`, `Proposed an edit to src/store.ts` or `Ran test`, one sentence for each of the agent's 18 tools, and a test fails when a new tool has none. A step's time shows only from one second (`1.2s`). A message queued while the agent works is labelled `Sends after this turn`, and screen readers are told it was queued ([#348](https://github.com/Hankaws/aperture/pull/348)).
- **The warm dark theme is called `clay`, not `claude`, and its contrast is checked.** The theme took a product's name; it is now `clay` in the theme list, the stylesheet and the head script. A theme saved as `claude` opens as `clay` and is saved again under the new name. The end-to-end contrast check measured only the dark and light themes; it now runs axe on every page and on the editor's red result in `clay` too, and checks the old saved value still opens it ([#346](https://github.com/Hankaws/aperture/pull/346)).
- **The homepage names the benchmark the numbers come from.** The hero no longer opens with "Stopped 27 of 27", which read like a catch rate on real pull requests. It now says the figures are from a listed set of 48 staged edits, that 6 changes no test covers got through, and that 1 of 15 correct edits was flagged, with a link to the list ([#345](https://github.com/Hankaws/aperture/pull/345)).

### Fixed

- **The end-to-end test waits for what it needs, not a fixed time.** Eight fixed pauses (300 to 700 ms) became waits for the thing itself: the bot panel gone, a dialog open or closed and focus back, the check strip done scrolling, the layout settled. The check that Composer does not count failures while a check still runs read the rows, Composer and the bar one after another, so a check finishing in between made a rightly held change look counted early; it failed one run in three here. It now reads them together ([#350](https://github.com/Hankaws/aperture/pull/350)).
- **Sign out takes the person's chats, bot and project with it.** Signing out ended the session on the server, but the editor's sidebar (added to `/app` in #319) read the last person's bot name, recent chats and saved project from this browser, and showed no Sign in. On a shared computer, the next person saw them. Sign-out now first tries to save the project to the account, then removes everything the person kept in this browser and their tab; the next page load removes what the leaving page wrote back. Settings of the device (theme, density, layout) stay. Some of the work only lives in this browser and is discarded on Sign out: the Composer thread and draft, standing rules, secret files, a local-model address, and unsaved edits the save could not send. A session that expires, or ends in another tab, does not destroy it: the data is hidden until the same person signs back in, and wiped if someone else does. Secret files (the same paths the account save leaves out) and a leftover GitHub token are not put in that lock: they are removed when the session ends, and signing back in restores the rest of the project. An offline reload keeps it. The sidebar says Sign in when nobody is signed in. The account menu opened below and left of the sidebar's avatar, off the screen, so a real mouse click on Sign out hit nothing; it now opens above. The launch smoke signs in, clicks Sign out with the mouse, reloads `/app`, and fails if any of it is still there; it also ends a session another way, checks the work is hidden, and checks the same account gets it back ([#347](https://github.com/Hankaws/aperture/pull/347)).
- **A failed install is amber unless the pull request broke it.** Since #308, a missing or half-finished install made Tests red. On Eng Perf's 137-PR run that was 3 new false reds on pull requests whose own CI passed: a stale bun lockfile, a pnpm lockfile config mismatch, and a native package that would not build on Node 24. None of them touched what gets installed. Tests is now amber when the install fails and the tests cannot run, and names the missing packages. It is red only when the change edits what gets installed (a lockfile, `.npmrc`, or the packages in a `package.json`, in the project's folders, above or below them), so the base's install is not the one failing. Real test failures stay red, and Types still checks without a half-installed package's types ([#344](https://github.com/Hankaws/aperture/pull/344)).
- **The launch smoke signs in through Grok.** It runs a stand-in for Grok's gate and opens the built site with a signed identity on every request, as behind the real gate. The visitor must be signed in with no click, hold the session cookie and the gate marker, be the person the gate named, and see no Sign out. With the cookie path broken on purpose, the visitor still looked signed in, because every request signed them in afresh; the smoke now fails on that ([#343](https://github.com/Hankaws/aperture/pull/343)).
- **Sign in with Grok is tested end to end.** The code that turns a Grok identity into a session had no tests. A real Better Auth now runs it against a stand-in gate. It signs in the person a verified token names. It signs in nobody and sets no cookie for a forged token. It leaves a bearer sign-in alone, keeps a session that belongs to the same person, and ends one that belongs to someone else. The hook now takes the function that sets a response cookie, still TanStack Start's in the app, so the tests can see every cookie it sets ([#342](https://github.com/Hankaws/aperture/pull/342)).
- **/docs is in the sitemap.** The docs page had no canonical address and was missing from `sitemap.xml`, so search engines were not told about it. It now has both, and a test makes every page either listed or named as kept out on purpose (sign-in, settings, chat, checkout, not found) ([#341](https://github.com/Hankaws/aperture/pull/341)).

## 0.45.0 - 2026-12-06

### Changed

- **The comment says the mistake.** On a red pull request, the first sentence is what the agent got wrong. The count stays under it. The first link says See this result and opens that pull request's check. The table stays. The log and the bot's reply are unchanged ([#337](https://github.com/Hankaws/aperture/pull/337)).
- **The answer comes first.** When Composer has replied, its steps fold into one line you can open. While it is still working, the steps stay open. A reply the connection cut off, in Composer or the bot, says the connection dropped ([#336](https://github.com/Hankaws/aperture/pull/336)).

### Fixed

- **A new package is named once.** Safety listed a package once for each dependency field it was in, so a library that names `next` as a peer and a dev dependency read "adds 4 dependencies: …, next, next". A package moved from `dependencies` to `devDependencies` also read as added. Now a package counts as added only when no field had it before, and is named once ([#339](https://github.com/Hankaws/aperture/pull/339)).

## 0.44.2 - 2026-12-05

### Fixed

- **Escape straight after Ctrl+J puts your bot away.** The panel's box takes focus a frame after it opens, and an Escape before that landed in the code, where the editor claims every Escape, so the panel stayed open. Until focus reaches the panel, Escape now goes to it first ([#335](https://github.com/Hankaws/aperture/pull/335)).
- **A busy image registry no longer stops a bot run.** Aperture Bot pulls its sandbox image, `mirror.gcr.io/library/node:22-slim`, before any test runs, and gave up the first time Google's mirror said its per-minute quota was used. It now tries again after 20 and then 45 seconds, and if the mirror still refuses, pulls the same official image from Docker Hub. An image set with `sandbox-image` is tried again but never swapped for another, and a pull that cannot work, such as an image that does not exist, is not repeated ([#335](https://github.com/Hankaws/aperture/pull/335)).

## 0.44.1 - 2026-12-04

### Fixed

- **Types reads a pnpm install and a shared tsconfig the way tsc does.** With pnpm, a package's own dependencies sit beside it in `node_modules/.pnpm`, and Agent Check looked for them at the top, so a test file's `expect(...).not` was red in a project whose `tsc` was clean. It also skipped the config a `tsconfig.json` extends from a package, so imports that need its options became `any` and were red as implicit anys. With the packages installed, it now follows both, in Agent Check and Aperture Bot. This was one of the two false reds on /proof ([#333](https://github.com/Hankaws/aperture/pull/333)).
- **/proof no longer links to a pull request that is gone.** One of the 137 measured pull requests, `eric2umeh/frontbill#394`, now returns 404 because its repository was deleted or made private. Its row and its counts stay, since it was measured, but it shows as no longer on GitHub instead of a link to a missing page ([#332](https://github.com/Hankaws/aperture/pull/332)).

## 0.44.0 - 2026-12-03

### Changed

- **The thread is the start.** An empty editor opens on Composer, including on a phone. Make a website sends that and opens a blank page. On the recorded demo that chip is not offered, and Try the demo still starts the recording. Nothing is kept until Apply ([#329](https://github.com/Hankaws/aperture/pull/329)).
- **The first screen is the action.** The paste box and "See one an agent got wrong" sit on one card, with a quiet light behind the headline. The words are unchanged ([#329](https://github.com/Hankaws/aperture/pull/329)).
- **Check every new change opens the pull request.** On a verdict, that button adds Agent Check and opens the pull request. GitHub's permission is the one yes. The workflow stays behind How it works. An account that cannot change the repository gets Send this to the person who can, which copies the comment ([#328](https://github.com/Hankaws/aperture/pull/328)).
- **A request can make a new page.** Composer and the bot create a file the project does not have when you ask for it, such as a website: `index.html`, and a stylesheet only if the page needs one. It is staged and checked like any other change, and the preview shows it. Nothing is kept until Apply ([#327](https://github.com/Hankaws/aperture/pull/327)).
- **The preview shows the change.** While a page, its styles, or a script it inlines is staged, the preview shows that change, not the files already kept. Staged switches back to Kept. Styles and the theme wait until you are looking at the kept files, so an edit does not land on the wrong copy ([#327](https://github.com/Hankaws/aperture/pull/327)).
- **The first thing is a result.** Under the pitch, paste the link someone sent you, or see one an agent got wrong. The examples say what happened, not the repository's name. The headline is unchanged ([#327](https://github.com/Hankaws/aperture/pull/327)).
- **A link does not fetch a repository.** Opening one from Check a PR, or from an address, asks first, including on an empty editor. Nothing is downloaded until Open it. The Open repo button still opens straight away when no project is open ([#326](https://github.com/Hankaws/aperture/pull/326)).
- **Coming back keeps the project.** Opening the GitHub repository that is already open leaves the thread and the files. Opening a different one, or a folder, asks first. The account still holds one project ([#326](https://github.com/Hankaws/aperture/pull/326)).
- **Check a PR can open that repository.** Under the verdict, Open this repository in the editor opens it here. Signed out, it waits until you sign in. A check is still made in the editor ([#326](https://github.com/Hankaws/aperture/pull/326)).
- **Chat is this project's conversation.** With a GitHub project open, Chat is the same thread as Composer: the same messages and the same box. It does not open a second chat, and it does not open the GitHub bot. The bot stays under Bots. A folder that is not on GitHub, and a project you have not started, still open your own chat ([#325](https://github.com/Hankaws/aperture/pull/325)).
- **A lesson for this project is the project's.** Saving one writes `.aperture/lessons.md`, and sending to GitHub includes it unless you leave it out. Aperture Bot reads that file from the default branch, before it checks out a pull request, and follows the notes. They are not rules: they cannot allow a write, and a pull request cannot change them. A note saved for every project stays on the account. It is not in the file, and it is not a bot rule ([#324](https://github.com/Hankaws/aperture/pull/324)).
- **One next move in Composer.** When the box is empty, its button is the next step: Build it, Send back, or Apply. A plan no longer offers a second Build it, and those three are not repeated above the thread. On a phone, a diff or the preview stays on screen, and Composer sits as a pill above the dock. The Composer tab still opens the thread ([#324](https://github.com/Hankaws/aperture/pull/324)).
- **The editor starts empty.** Until you open a folder, open a GitHub repository, or try the demo, it does not call harbor-api yours. It asks what to change, offers a few examples, and keeps the file tree folded. The sidebar names the open project. With no project yet, Chat is your own ([#324](https://github.com/Hankaws/aperture/pull/324)).
- **Signed-in pages use that sidebar too.** Check a PR, the scoreboard, the proof and the docs use it, and the editor's title bar no longer repeats the logo, Settings or the account ([#324](https://github.com/Hankaws/aperture/pull/324)).
- **Needs you opens the thing, and the row is the next move.** One list in the sidebar, not a new page: an editor run under Review, a bot pull request waiting, and a run a rule refused. An editor row opens that run on the agent board. When files are staged the row says Apply and the title, and clicking applies once the checks are clear, not before, and not with Apply anyway. If the checks never clear, the board stays open. A bot row opens that bot's tasks. GitHub is a second link. A refusal offers Allow this and Keep this deny ([#324](https://github.com/Hankaws/aperture/pull/324)).
- **A script that leaves the package registries waits for a card.** The card names the script, shows the script from `package.json`, and names the extra host. Nothing runs until Run it. Allowing it starts the run and lets the sandbox reach the hosts the card showed. A script that later names a new host waits again ([#324](https://github.com/Hankaws/aperture/pull/324)).
- **A bot rule changes by a pull request.** On a deny, Allow this or Keep this deny opens a pull request that edits `.aperture/bot.json` on the default branch. The running pull request still cannot loosen the file that judges it, because that file is read from the default branch before checkout. Exceptions come first: a deny, and an allow that is not for everyone. The rest sit behind All rules. With no file, those exceptions are the built-in ones (a tick cannot push, a person can) ([#324](https://github.com/Hankaws/aperture/pull/324)).
- **A decision stays on the pull request.** An allow and a refusal both leave one line: the action, who started it (a person, a tick, a schedule, or always-allow), the rule, and the commit. After that line is edited, the hidden `<!-- aperture-bot -->` summary still keeps those, so the Bot page can say what was allowed or refused. A refusal keeps the rule as the line, not the allow ([#324](https://github.com/Hankaws/aperture/pull/324)).

### Fixed

- **Code that is declared and never used is worth a look, not red.** In a project with `noUnusedLocals` or `noUnusedParameters`, an unused import, variable or type made Types red, in the editor and in Agent Check, and held the change back. Two of the four false reds on `/proof` were nothing else. It is now amber: "Declared and never used, worth a look". A real type error in the same change is still red, and is the one named ([#330](https://github.com/Hankaws/aperture/pull/330)).
- **One Apply, and one list of examples.** While Composer's empty box says Apply, the same button beside the diff steps aside. The empty start does not repeat those examples in Composer, so opening the demo is one click. A project that arrives after that fold opens its file tree ([#324](https://github.com/Hankaws/aperture/pull/324)).

## 0.43.1 - 2026-12-02

### Fixed

- **A release no longer gets a lockfile warning.** `npm version` writes the project's new version into `package-lock.json` as well as `package.json`, and Agent Check called that "package-lock.json moves with no dependency change in package.json" on every release pull request (Aperture's own #317 and #321 among them). An npm lockfile whose only change is the project's own version, matching `package.json`, is no longer worth a look. A lockfile that moves anything else, or whose version `package.json` does not share, still is ([#322](https://github.com/Hankaws/aperture/pull/322)).

## 0.43.0 - 2026-12-02

### Added

- **Rules for what the bot may do.** A repository can say, in `.aperture/bot.json`, what a person, a tick, a schedule, or work the bot started on its own may do. A deny is read before an allow. With no file, the bot works as it does today, except one thing: while a pull request waits for review, only a person's comment on it may push another commit. A tick does not push onto it, and the reply says to comment there instead. A schedule still opens a pull request for red CI, and `always-allow` still does the brief's idea or a red fix, but neither of those pushes onto a pull request that is waiting. A file that is empty or broken refuses every write and still replies, so the bot can say why. A skill cannot allow a write. When a run is refused, the reply and the Bot page name the rule ([#319](https://github.com/Hankaws/aperture/pull/319)).
- **A docs overview at `/docs`.** The editor, Agent Check, and the bot, then the two commands that start them ([#319](https://github.com/Hankaws/aperture/pull/319)).

### Changed

- **The editor uses the same sidebar as Bots and Chat.** Editor, Check a PR, Bots, Chat and New chat stay on the left, with recent chats under them, so opening the editor does not leave the rest of Aperture. It folds to icons, and that choice is the one already remembered. On a phone the editor's title bar opens the same menu ([#319](https://github.com/Hankaws/aperture/pull/319)).

### Fixed

- **The editor works by keyboard.** Every dialog (the file palette, File history, the agent board, New file, Rename, Help, Open from GitHub, Send to GitHub, save hooks, pull request checks and the phone menu) now takes focus when it opens, keeps Tab inside, closes on Escape, gives focus back to what opened it, and is announced as a named dialog. Before, Tab walked out of every one onto the page behind, and focus fell to the top of the page when one closed. Help also scrolls now, and has a Close button: it was taller than most screens, with nothing to focus. Choosing a suggestion or pressing Build it leaves focus in Composer's box, where before it fell to the top of the page, 84 Tabs from the suggestions. A file in the tree is one Tab stop, with F2 to rename and Delete to delete (Undo brings it back), which brings the suggestions to 53 Tabs from the top. Closing Ask Aperture Bot gives focus back to the code, and choosing from the Open project menu gives it back to the menu's button. The end-to-end run now drives each of these by keyboard ([#320](https://github.com/Hankaws/aperture/pull/320)).
- **The site passes axe's WCAG 2.2 A and AA rules, and CI keeps it that way.** A run of every page and the editor's plan, red result and Apply anyway states, on a computer and a phone, found five kinds of problem, all fixed. Buttons whose spoken name did not contain the words on them, so a voice-control user saying what they see got no answer: the editor's check rows, the /check examples, the editor's search box, the status bar's task and Ask Aperture Bot. Settings, Agents had an unlabelled agent-kind list and a "How it works" link marked only by colour, 2.3:1 against the text around it. It is now underlined. The /agent-check settings table, which scrolls sideways on a phone, could not be reached from the keyboard. The /scoreboard pull request links on a phone (15px tall) and a plan step's move and remove buttons (20px) were under 24px. The end-to-end run now checks those rules on eleven pages and the editor's plan and red result, on a computer and a phone ([#318](https://github.com/Hankaws/aperture/pull/318)).

## 0.42.0 - 2026-12-01

### Changed

- **Text contrast is now checked on every pull request, and the one failure it found is fixed.** An axe audit of every page, in all four themes, at desktop and phone width, and of the editor's plan, green, red and Apply anyway states, found one piece of text under 4.5:1: the dimmed step number on the Bot page, at 3.2:1 dark and 2.7:1 light. It is now dimmed by colour, not opacity. The end-to-end run now measures text contrast on nine pages and the editor's red result, in the dark and light themes, and fails on any text under 4.5:1. That includes short text axe leaves undecided but measures low ([#316](https://github.com/Hankaws/aperture/pull/316)).
- **The editor fits a phone better.** On a first visit the demo suggestions come before the "New here?" guide, which above them filled the screen and pushed them out of sight. On a 360px phone the model picker no longer slides under the Plan button. With a change under check on a short phone the file path row gives its height to the code, and the check strip leaves room for the rest of the screen, so a red result on a 640px-tall phone shows 170px of code instead of 64. The empty progress bar beside "Build this plan" is gone until a step is done. The rule, skill and feedback buttons in Composer, the file links in the review guide and the check legend's Got it are at least 24px tall ([#315](https://github.com/Hankaws/aperture/pull/315)).
- **On a phone, the check strip says what is below its edge.** Since [#275](https://github.com/Hankaws/aperture/pull/275) it is capped and scrolls on its own, and a row cut off at the bottom was the only sign of more. A fade now covers the edge with a button that names what is under it ("1 more check below", or the files) and scrolls there; it goes once the strip is at its end, and does not show on a computer ([#314](https://github.com/Hankaws/aperture/pull/314)).

## 0.41.0 - 2026-11-30

### Added

- **/proof reports how the Agent Check Action did on 137 real agent pull requests.** The Action was run in full, locally, against Aperture 8f2ab36 (v0.38.0), with a 4-minute test cap (the Action default is 10). Of 7 reds on pull requests whose own CI passed, 3 were real defects and 4 were false. On 29 pull requests whose CI failed a build, test or lint job, it was red on the same problem for 2 of them, and on 3 of the 70 CI-failed pull requests that ran. Misses, false reds, the two clone timeouts and the nine repositories over the size limit are listed. The fake-package check and maintainer mode were not in the measured SHA ([#304](https://github.com/Hankaws/aperture/pull/304)).

### Changed

- **New accounts are made with Google or X only.** Email and password sign-up is closed on the server: a direct call to the sign-up API is refused with a message pointing to Google or X, and the sign-in page no longer has a Create account form. Accounts that already have a password still sign in, from a quieter "Sign in with email" link under the Google and X buttons. The terms and README say the same ([#310](https://github.com/Hankaws/aperture/pull/310)).

## 0.40.0 - 2026-11-30

### Added

- **Agent Check finds and runs the tests a project actually has, and a timeout is no longer a failure on its own.** With nothing set, it now runs the root `test` script with the project's package manager (npm, pnpm, yarn or bun), and when there is none, the first of turbo, nx, pnpm or npm workspaces, uv, tox or pytest, `cargo test --workspace` and `go test ./...` that the project has and the runner can run; a project with none says why instead of passing. A new `test-command` input (`--test-command`) sets the command, and `test-directory` (`--test-dir`) a folder inside the project; both can also be `tests.command` and `tests.directory` in `.aperture/checks.json`, read from the base branch so a pull request cannot swap the command for one that always passes. A test run that hits `timeout-minutes` is amber with the reason, and red only when the base finishes in that time. A project in a subfolder (`working-directory`) now runs its base comparison in that subfolder, not at the repository root ([#305](https://github.com/Hankaws/aperture/pull/305)).
- **Maintainer mode for Agent Check and `/check`.** An opt-in set of reviews for open-source projects that get a lot of agent pull requests: a possible duplicate (another open pull request with largely the same files, a similar title, or the same linked issue), a missing AI disclosure when the repository's CONTRIBUTING or pull request template asks for one, source changed with no test touched, and a diff over a size the project sets (40 files or 800 lines unless set otherwise). Findings are always amber, never red, so they cannot fail the Action or block a merge on their own, and they stay one Maintainer row rather than a thread of comments. Off unless the Action is run with `mode: maintainer` or `.aperture/checks.json` enables it; each review can be turned off or set there. The base branch's file is the one in force. The possible-duplicate review lists other open pull requests through GitHub's API, read-only, with the workflow's token; `/check` does the same when a read token is present, and otherwise compares titles from the public pulls page ([#295](https://github.com/Hankaws/aperture/pull/295)).
- **New packages are looked up on the npm registry.** A name a pull request adds that the registry does not have is red, as a likely made-up name. One first published in the last 7 days, or with 100 or fewer downloads in the last week, is amber. Established packages are checked and not held. Workspace, file, git and private-registry packages are skipped. A failed lookup says it couldn't check, and is never a pass and never red. Lookups are cached. The same rule runs on `/check` and in Agent Check, where `check-registry` is on by default and can be turned off. The Action's README now says the lookup sends only the package name, never the project's code, and that a comment is no longer the only thing that leaves the runner ([#294](https://github.com/Hankaws/aperture/pull/294)).
- **`/check` shows the pull request's own CI.** Under the verdict, a line such as "This PR's CI: 2 failing (lint-and-test, Vercel). Aperture didn't run those." is taken from GitHub's check runs and statuses for the head commit, so a clear Aperture result is never read as covering jobs it did not run. When the description claims the tests pass and that CI is failing, Description is amber with the same caveat ([#294](https://github.com/Hankaws/aperture/pull/294)).
- **The Agent Check CLI is ready to publish on npm, with stop hooks for Claude Code, Cursor, Codex and Copilot.** `npx aperture-agent-check check --base origin/main` checks the local working tree (commits, staged and unstaged edits, and untracked files) with the same checks as the GitHub Action, exits 1 when a check is red, and prints JSON with `--json`. Copy-paste hook configs in `packages/agent-check/hooks` send the agent back once on red so it can fix the change before it finishes. The package is not published from this pull request: after merge, a tag `agent-check-v1.0.0` and the `NPM_TOKEN` secret start the publish workflow, with provenance ([#293](https://github.com/Hankaws/aperture/pull/293)).

### Changed

- **Pro and Team are coming soon, with no checkout or prices.** Hobby stays free (the editor, your own model key, and the self-hosted Agent Check Action). The pricing page, landing plans section, and README no longer show prices, run counts, or seat counts for Pro and Team, and nothing on those cards opens checkout. The README no longer documents a Paddle setup; when paid plans are sold, billing will go through Polar ([#306](https://github.com/Hankaws/aperture/pull/306)).
- **The signed-out demo has no Apply anyway.** On a red check in the demo, Apply is fully blocked and Send back is the way on; the one-confirm Apply anyway override stays in the signed-in editor, and Ctrl/Cmd+Enter in the demo no longer points to it ([#307](https://github.com/Hankaws/aperture/pull/307)).
- **Landing pages no longer download the bot or the preview bridge up front.** Chat heads, the summonable bot, and the zod-backed preview-host installer load after first paint (the preview bridge only if the page is framed). That keeps editor-adjacent chat code and zod out of the first JavaScript the home, /check and /pricing pages need to paint ([#302](https://github.com/Hankaws/aperture/pull/302)).
- **Pages draw sooner because the stylesheet comes inside the page.** The site's styles are now part of the HTML itself instead of a separate file the browser had to fetch before drawing anything, so the first paint no longer waits on a second request and pages are styled from the first frame ([#299](https://github.com/Hankaws/aperture/pull/299)).
- **Pages draw sooner because the fonts are served by Aperture itself.** IBM Plex Sans and Mono now come from the site instead of Google Fonts, so the first paint no longer waits on a stylesheet from another server, the body and heading fonts are fetched together with the page, and text shows in a fallback font until they arrive. Only the latin faces the site uses are shipped. Nothing is requested from Google Fonts anymore ([#298](https://github.com/Hankaws/aperture/pull/298)).
- **Sandbox allowances are 70 runs a month on Pro and 200 per seat on Team, pooled across the org.** Founding prices use the same caps. A Team billing org shares one monthly counter (200 × seats). Until checkout creates orgs and invitations add members, a Team account without an org is one seat (200 runs) on its own counter ([#292](https://github.com/Hankaws/aperture/pull/292)).

### Fixed

- **Release links work when pasted into Markdown.** `npm run release-url` encodes `*` and `_`, so a release note with bold or an underscore no longer turns into formatting that breaks the link in a chat or a README ([#311](https://github.com/Hankaws/aperture/pull/311)).
- **Agent Check no longer reads a missing or failed install as clear.** When `package.json` declares packages and none are installed, or the install stopped partway and some are missing from `node_modules`, Tests is now red and names the missing packages, instead of a gray "not run" that left the verdict clear. Types then checks without the half-installed packages' types, so it no longer reports errors like an implicit `any` that only the missing packages caused. A monorepo package whose packages are hoisted to the repository root counts as installed, where before its tests were skipped as not installed. With `run-tests: false` nothing changes ([#308](https://github.com/Hankaws/aperture/pull/308)).
- **The README's one-line Agent Check install works again.** `aperture-agent-check` 1.0.0 is on npm, so the README, Agent Check's README and the hooks README point back to `npx aperture-agent-check check --base origin/main`, and the from-source steps from [#300](https://github.com/Hankaws/aperture/pull/300) are gone ([#303](https://github.com/Hankaws/aperture/pull/303)).
- **The Terms page names Polar, not Paddle, as the seller of Pro and Team.** Section 8 now says Polar is the merchant of record and handles payment and VAT, that Polar's buyer terms apply, and that a plan is cancelled in Polar's customer portal, matching the pricing page's Polar checkout links ([#301](https://github.com/Hankaws/aperture/pull/301)).
- **The Agent Check install steps work before the npm release.** The README and Agent Check's README now show how to build the CLI from source and run it with `node`, because `npx aperture-agent-check` returns a 404 until the package is published. The `npx` line stays as the step to use once it is ([#300](https://github.com/Hankaws/aperture/pull/300)).

## 0.39.0 - 2026-11-29

### Changed

- **Plans, prices and checkout wording on the pricing page.** Hobby stays free ($0 / mo). Pro is $12 / mo (founding price $9 / mo for the first 50 customers, locked for 12 months) and Team is $29 / seat / mo (founding price $19 / seat / mo for the first 50 customers, locked for 12 months). Pro and Team add hosted Agent Check / Aperture Bot and a server sandbox; their buttons say "Checkout opening soon" until an https checkout URL is set in `VITE_POLAR_CHECKOUT_PRO` or `VITE_POLAR_CHECKOUT_TEAM` (`src/lib/billing/checkout-urls.ts`), at which point the button becomes a link to it. There is no live checkout yet, and no GitHub Sponsors link ([#289](https://github.com/Hankaws/aperture/pull/289)).
- **The one-line pitch is now "Open-source, deterministic checks for AI agents' pull requests."** It opens the README, the landing page, the tab title and the share-card description, and Agent Check's README and marketplace line. The landing page points first at `/check` and adding one GitHub Action step, then the editor. `/check` and the empty Composer say what could not be checked, and the Tests bullet in Agent Check leads with a change that weakens the tests ([#288](https://github.com/Hankaws/aperture/pull/288)).

### Fixed

- **The shared Grok live-preview sign-in secret is no longer in the source.** "Sign in with Grok" in the App Builder preview now reads `GROK_PREVIEW_CLIENT_SECRET` from the environment. If that is unset, preview sign-in stays off; production still uses the per-app `GROK_AUTH_*` values the host injects ([#286](https://github.com/Hankaws/aperture/pull/286)).

## 0.38.0 - 2026-11-29

### Added

- **Connect with GitHub instead of pasting a token.** The Bot page, Settings and the editor's Open GitHub offer Connect with GitHub: GitHub's own approval screen, then straight back with the account connected (and, in the editor, the repository list open). The token GitHub gives is saved on the account, encrypted, exactly as a pasted one is, and the pasted token stays one click away under "Or paste a token". A one-time state in a short-lived cookie means only the browser that started it can finish it, and the way back only goes to a page on this site. It turns on when the deployment has a GitHub OAuth app (`GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`); without one, nothing changes ([#287](https://github.com/Hankaws/aperture/pull/287)).
- **The editor says what to do on a first visit.** Above Composer's suggestions, a short guide gives three things to know: try a suggestion (and what "a check holds this" means), bring your own code with Open a folder and Open from GitHub right there, and that answers on this site are recorded runs on the sample project, free and with no key, while Aperture Bot runs a real model on your own repository (on a host with live models it points to adding a key instead). Got it, or the ×, hides it for good in that browser, and How this editor works opens the full help ([#287](https://github.com/Hankaws/aperture/pull/287)).
- **The agent scoreboard is read again every week.** A workflow reads the projects' git history every Monday and opens a pull request with the new numbers, a table of each agent's totals and what moved since the last snapshot, and starts CI on it, so `/scoreboard` stays current once a person merges it. A week where nothing but the date changed opens nothing, and a run that cannot read every project fails instead of proposing a board where that project's agents seem to have stopped. `npm run scoreboard` takes `--summary <file>` for that table and `--repos` to read other projects, and the page says it is read weekly ([#284](https://github.com/Hankaws/aperture/pull/284)).

### Changed

- **Every link and button is at least 24 by 24 pixels, and the Open project menu works from the keyboard.** The site's top bar and footer links were 20px tall (Bot was 22 by 20), and so were the project names on `/scoreboard`, Choose its face, Only some repositories?, and the editor's breadcrumb and status bar for a mouse; all now meet the 24px minimum (WCAG 2.5.8) without looking any different. The editor's Open project menu is a real menu for screen readers, takes focus when it opens, moves with the arrows, Home and End, and closes with Escape back onto its button or with Tab ([#287](https://github.com/Hankaws/aperture/pull/287)).

## 0.37.0 - 2026-11-28

### Added

- **Add Agent Check to a repository from its check.** Every result on `/check` now offers **Add it to** the repository: it opens GitHub's new-file page there on the default branch, with `.github/workflows/aperture-agent-check.yml` filled in, and you read it and commit it or open a pull request (GitHub offers a fork to someone who cannot write to it). The workflow is written for that repository: it installs with `npm ci`, `npm install` when there is no lockfile, pnpm, yarn or bun, as the root `package.json` and lockfile say, and with no `package.json` at the root it runs without the tests. The workflow is shown beside the button to read first, scrolling sideways on a phone instead of wrapping lines into what looks like new keys ([#282](https://github.com/Hankaws/aperture/pull/282)).

### Fixed

- **The Agent Check workflow uses the newest release.** The Bot page, the landing page and the action's README told people to write `hankaws/aperture-agent-check@v1.2`, nine releases old: it ignored `comment: true`, so no badge or comment, and it ran the checks from before `/check` stopped calling valid TypeScript broken. They now say `@v1`, which the daily release check keeps on the newest release ([#282](https://github.com/Hankaws/aperture/pull/282)).

## 0.36.0 - 2026-11-28

### Changed

- **Check a PR says its verdict in a sentence, and the editor waits for the last check.** `/check` shows "Held back: this pull request fails 1 of 2 checks" or "Nothing fails: all 3 checks passed", the editor's wording, and announces it to screen readers; a shared `?pr=` link keeps its space while it loads, so the page no longer jumps (layout shift 0.18 to 0.01 on a phone), and its smallest text is 12px. "Try one" leads with a red catch labelled with its agent (Copilot · 1 red, Tagline#43), then one clear and one to look at, and the landing page takes a pasted link under its headline. In the editor, the verdict says "Checking: 5 of 6 done, 1 failing so far" until every check is in, instead of "Held back: fails 1 of 6" that changed under you, and Composer waits too; "Make it a check" keeps its place meanwhile. The command palette highlights only the selected row (it painted every row), hover shows, and typing `>` no longer leaves an empty Files heading. A deleted line keeps its red tint as the cursor line, and the light theme's "look" colour clears 4.5:1 on its tint (was 4.39:1) ([#278](https://github.com/Hankaws/aperture/pull/278)).
- **Aperture's own pull requests carry the Checked by Aperture comment.** Its CI now runs Agent Check the way users run it, through the action's own `action.yml` with `comment: true` and `pull-requests: write`, so the inputs, the default token and the comment are tried on every pull request, and anyone browsing the repository sees what it looks like ([#280](https://github.com/Hankaws/aperture/pull/280)).

## 0.35.0 - 2026-11-27

### Added

- **Checked by Aperture, on the pull request.** Agent Check's run summary now opens with a badge, green "nothing red" or red "held back", that links the pull request on Aperture's public checker. With `comment: true` (and `pull-requests: write`), it also keeps one comment on the pull request with the badge, the verdict and a line per check, updated in place on every push so it never piles up. It is off by default, being the one thing the action sends anywhere, to GitHub's own API with the workflow's token; without the permission, or on a fork's pull request, the run says so and the checks stand. The Bot page's Check tab hands out the workflow with the comment on, saying what each line does ([#277](https://github.com/Hankaws/aperture/pull/277)).

### Changed

- **The release check reads what an action was built from in its notes,** which "Build from Aperture" writes from the commit it actually built. A build that changes no file makes no commit, so its tag lands on the previous build commit, and reading that commit's message called Agent Check v1.9 and Aperture Bot v1.21, built from v0.34.0, stale on every daily run. A tag that is not on a build commit is still a failure ([#274](https://github.com/Hankaws/aperture/pull/274)).

### Fixed

- **`/check` stops calling valid code broken.** Before a parse error turns a check red, TypeScript's own parser must agree, so `catch (e: unknown)`, `let x!: T`, `<Form<Dto>>`, generic arrow functions, `export default interface`, import attributes and JSX in `.js` files pass; a real syntax error still goes red and now says what is wrong ("Merge conflict marker encountered", "'catch' or 'finally' expected"). Imports resolve the way TypeScript does: tsconfig `paths` are read from the package's own tsconfig, relative to its `baseUrl` (`@/x.js` finds `src/x.ts`), and a bare import is looked for under `baseUrl` before it is called an undeclared package. An imported image is there even though its bytes are not text, a name declared in the `.d.ts` beside a `.js` file is exported, and a file in a build or code generator's output (`dist/`, `__generated__/`) is not called missing. Past the import limit, a missing import is not judged at all. The light Types check reads `let a = 0, c: string[] = []` one name at a time and no longer reports `string` in a generic call as a missing name. The tests rule lets a `&&` test script gain a step (worth a look, not red), and no longer holds `process.exit(1)` in a test or a clean exit in a script with a `#!` line. The page reads the whole description, so Claude Code's pull requests are named as its, and a draft shows as open. Re-run on the same 137 agent pull requests as the proof run: 6 red instead of 32, with the same 5 real catches ([#276](https://github.com/Hankaws/aperture/pull/276)).
- **A red result fits on a phone.** A red result no longer crowds out the code. The check strip is capped at under half the screen and scrolls on its own, so the code and the bar with the verdict and **Send back** stay on screen above the tab bar; before, the code shrank to nothing and the bar was pushed under the tabs. Three text colours now clear 4.5:1: function names in the light theme's code on a deleted line, the caption under the landing page's demo, and the line under "Make your first bot" on the Bot page. The test of the /agent-check example no longer depends on whether Node prints a failing test as `not ok` or `✖`, so it passes on Node 22 and 24 ([#275](https://github.com/Hankaws/aperture/pull/275)).

## 0.34.0 - 2026-11-27

### Added

- **An agent scoreboard.** `/scoreboard` shows how agents' pull requests held up in 18 busy open-source projects over 90 days (dotnet/runtime, VS Code, PostHog, Sentry, Supabase, n8n, the Vercel AI SDK and more): for Copilot, the Claude GitHub app, Claude Code and people, how many merged, how many were reverted and how many needed a fix within 14 days, with each reverted or fixed pull request linked to GitHub and to its check on `/check`. It is read from each project's git history, so anyone can read it again with git alone (`npm run scoreboard`), and kept as a dated snapshot. The page says what it cannot see: an agent that commits as its person (Codex does) counts as that person, Claude Code is a person working with it, and fixes rarely name what they fix. Bots that are not agents count as neither side ([#271](https://github.com/Hankaws/aperture/pull/271)).
- **Search engines can find the public pages.** `robots.txt` lets them in, keeps them out of `/api/`, and points to `sitemap.xml`, which lists the public pages (the landing page, Check a PR, the scoreboard, the Bot page and its tabs, the editor, the benchmark, pricing, the changelog and the policies). Each of those pages names its one canonical address, so the same page reached with a query or a tab counts once ([#269](https://github.com/Hankaws/aperture/pull/269)).

### Changed

- **The app leads with the checks.** The sidebar opens with Editor and Check a PR, then Bots and Chat, and the Aperture name goes to the editor; New chat is a row under them. Aperture Bot's corner bubble is smaller, no longer pops up a hello, and no longer carries a count of setup steps that read as unread messages; the bot and its tour are still there. On a red result, Send back is the one main button beside the verdict, Make it a check is a button next to it instead of a small grey link, and Apply anyway is a quiet choice that asks once ("Apply with 2 failing checks?") and now does apply: before, it did nothing. Settings opens on Models, and Escape closes your bot's panel from anywhere on the page, not only from inside it ([#270](https://github.com/Hankaws/aperture/pull/270)).
- **The check verdict leads the editor.** It is larger, says plainly whether the change is safe ("Safe to apply: nothing new fails (5 passed, 1 already failing)" instead of "5 of 6 passed", or "Held back: this change fails 2 of 6 checks"), and Composer says the same sentence, in green or red, under the staged change and in its bar above the input. Passing checks fold under "Show all N checks" on a computer too, as on a phone. The empty Composer says what Aperture promises (every change is checked before it touches your files) and offers "Make listTasks return a number", a demo a check holds back. The selected file in the review strip is readable in the light theme, and the review guide's risk dot is announced to screen readers ([#268](https://github.com/Hankaws/aperture/pull/268)).

## 0.33.0 - 2026-11-26

### Added

- **Check any public pull request.** Paste its link at `/check`; no sign-in, nothing installed. Aperture reads the pull request's diff, rebuilds each changed file before and after, and runs the checks that need nothing installed: Parses, Imports resolve, Safety, the tests' tampering rule and the project's own checks. Types and the tests are marked as not run here, with Agent Check named as where they run. The page's address is the result's link, with a comment ready for the pull request and a post for X. It reads GitHub's pages, diffs and raw files rather than its API, whose allowance for a server without a token runs out quickly ([#266](https://github.com/Hankaws/aperture/pull/266)).

### Changed

- **The landing page shows the catch.** The headline is "Agent mistakes, caught. Never twice.", and the hero plays four steps from a real pull request: Copilot writes `await test(...)` inside a describe that is not async, the checks hold it, one click makes it a project check that proves it catches its own example, and a week later Codex makes the same mistake and Project checks catches it. Each step can be clicked; with reduced motion it shows the end ([#265](https://github.com/Hankaws/aperture/pull/265)).
- **Aperture checks itself with its own project checks.** Six rules this project learned the hard way are now in `.aperture/checks.json`, on every change and pull request: no `@/` import in a test file, a server function's input is a zod schema, no `enum`, a look at parameter properties, and the editor kept out of the landing page's download ([#264](https://github.com/Hankaws/aperture/pull/264)).

## 0.32.0 - 2026-11-25

### Added

- **How agents' pull requests held up.** The Bot page's Check tab scores a repository: for each agent (Copilot, Codex, Devin, Jules, Claude, Claude Code, Cursor, Aperture Bot), the pull requests it merged in the last 90 days, how many were reverted, and how many needed a fix within 14 days, with people's for comparison and links to each one. It is the number the teams shipping the most agent code judge it by. A revert counts when a pull request says "Reverts …#N" or is titled Revert "…"; a fix only when a pull request says in its own words that it fixes #N, not in a quote or code. On Aperture's own 254 pull requests, a looser rule counted fixes that were never there; this one counts none, and the page says what it cannot see ([#262](https://github.com/Hankaws/aperture/pull/262)).
- **A check offered when a mistake keeps happening.** The check strip now notes the kind of each red finding (a type error by its code, an import of a file that is not there, a skipped test, a key in the code), once per staged change. When the same kind turns up in three changes within a week, it says so ("This keeps happening: TS1308 …, in 3 changes this week") and offers **Make it a check**, or **Not now**, which keeps it quiet for a month. Kept in your browser, per project ([#262](https://github.com/Hankaws/aperture/pull/262)).

### Changed

- Aperture Agent Check releases itself, like Aperture Bot: its "Build from Aperture" run, given a version, tags the build, publishes the release and moves `v1`, with nothing left to do by hand. Both actions' builds now refuse a version that is not `vX.Y`, one that is not newer than the newest release, and Aperture code older than Aperture's live release, the three slips behind Agent Check v1.3, `v.1.4` and v1.6 ([#262](https://github.com/Hankaws/aperture/pull/262)).

## 0.31.0 - 2026-11-24

### Added

- **Turn a mistake into a check.** A project can now keep its own checks in `.aperture/checks.json`: for each mistake, a pattern for one line, the files it applies to, the line it was made to catch, and what to write instead. Each line a change adds is read against them, code or not, in the editor (a Project checks row, red holds Apply), in Aperture Agent Check and Aperture Bot (with an annotation on the line), and in `check_change`. Under a red check, **Make it a check** asks Composer to write the check for that mistake. A new check must catch its own example, and says how many lines it already matches in the project; the checks in force are the ones already there, so a change cannot remove one to get past it, and Safety says when one is removed or changed. This is how the teams shipping the most agent code keep it trustworthy: each mistake becomes a check, not one more line in a prompt. Agent Check also no longer puts two annotations on the first line it reports ([#260](https://github.com/Hankaws/aperture/pull/260)).

## 0.30.0 - 2026-11-24

### Fixed

- The checks stop reporting imports and tests that are fine. Run on 83 real pull requests opened by AI agents (Claude Code, Copilot, Cursor, Codex) in nine open-source TypeScript projects, Aperture Agent Check went red on 37, nearly always wrongly; with this change it is red on 19, and none of those is Imports, Tests or Safety. Imports now finds `x.ts` behind `import "./x.js"` (how ES-module TypeScript is written), reads names from `export { type A, B }` lists, counts a package declared in any `package.json` of a monorepo, one of its own workspace packages, or one that comes with `@types/…` (such as `vscode`), and leaves `fs/promises`, `#` imports and imports above the checked folder alone. Agent Check, run in one package of a bigger repository, reads the other `package.json` files there. Tests moved to another file of the same change are no longer counted as removed, and a skip that names its condition and reason (`test.skip(isCloudflare, "…")`) is amber, worth a look, instead of red; `test.skip(` written inside a string (a test's own fixture) is not counted as a skip. The editor's checks get the same fixes ([#258](https://github.com/Hankaws/aperture/pull/258)).

## 0.29.0 - 2026-11-23

### Added

- Releases are checked every day, so Aperture Agent Check and Aperture Bot cannot quietly ship an old build. A new check (`npm run release:verify`, and a daily workflow) fails when an action's release is not on the commit its build made, when `@v1` is not on the newest release, or when an action was built from Aperture code older than Aperture's live release, and when an Aperture version was skipped or tagged on the wrong commit. Each failure says how to fix it. It found this week's two slips: Agent Check v1.3 tagged before its build finished, and Aperture Bot v1.15 published on the old build ([#255](https://github.com/Hankaws/aperture/pull/255)).

### Fixed

- Aperture Agent Check and Aperture Bot now look for keys in every changed text file, not only in code. Before, Safety skipped any file that was not JavaScript, TypeScript, JSON, HTML or CSS, so it missed a key in a workflow, a YAML config, a `.pem` or a Python script, values written into a `.env`, a deleted CI workflow and a YAML lockfile that moved, and it said "no CI changes" on a pull request that added a workflow. Those files are now read before and after for Safety only, a change with no code in it gets Safety instead of "nothing to check", and the summary lists which files only Safety read. A CI or lockfile finding also no longer names its file twice ([#256](https://github.com/Hankaws/aperture/pull/256)).
- Import patch reads a patch with several files correctly, with or without `diff --git` lines between them. Before, a patch adding two new files without those lines put both into the first one. New files keep their last newline (unless the patch says `\ No newline at end of file`), a second hunk in a file lands where the first one moved it, a removed line starting with `--` no longer ends the hunk early, and `+++ /dev/null` deletes a file. External agents that send a diff get the same fixes ([#254](https://github.com/Hankaws/aperture/pull/254)).

## 0.28.0 - 2026-11-22

### Added

- **A review guide for every change, and a receipt in your pull requests.** Under the checks, a staged change now says where to start reading and why ("Start with tests/store.test.ts: it changes the tests"), then lists each file in order of risk: it changes the tests, the CI or the dependencies, touches sign-in, security or billing code, deletes a file, changes what other files import, is large, or was edited without the agent reading it first. Each file shows the plan step that made it, and the guide lists the files the agent read without changing. When you open a pull request from Aperture, a tick (on by default) adds the same receipt to its description, for the runs behind the files you send. Nothing is asked of a model ([#252](https://github.com/Hankaws/aperture/pull/252)).
- **Visual proof.** When a staged change touches a page, the check strip now shows the page before and after, side by side, at desktop or phone width, with what changed outlined and how much of the page moved ("1 area changed, 3% of the page", or "No visible change"). A change that makes the page scroll sideways where it did not before is called out. The pictures are drawn in your tab from the files, with no model and nothing sent ([#251](https://github.com/Hankaws/aperture/pull/251)).

## 0.27.0 - 2026-11-21

### Added

- **Best of 3, judged by the checks.** Type a task in Composer and pick Best of 3 from the + menu: it shows what three runs cost on your key, then runs the task three times in the background on the same files, each checked like any other run. When all three are in, the agent board ranks them by what the checks found (fewer red checks, clear on the first try, fewer amber, more checks passed, then the smaller change), says in a line why the best one won, and lets you compare any two side by side or open the best for review. The Composer panel shows it as one line until you pick ([#249](https://github.com/Hankaws/aperture/pull/249)).
- A sixth check, **Safety**, on every staged change, in Agent Check on every pull request, and in `check_change` for any agent. It is red when a change writes a key or token into the code (GitHub, AWS, xAI, OpenAI, Anthropic, Google, Slack, Stripe, a private key) or values into a `.env` file, and when it switches a check off to get past it (`// @ts-nocheck`, `strict` loosened, a lint or typecheck script emptied): Apply waits, and the agent is told to read the key from the environment or fix what the check found. A new dependency, one from a URL, an install script, an edited CI workflow, a lockfile that moved on its own, and a new `@ts-ignore` or `eslint-disable` are amber, to look at, and hold nothing. A key is never repeated, only its kind and its line ([#248](https://github.com/Hankaws/aperture/pull/248)).

### Fixed

- A bot at work no longer trips its own limit. While a task runs, the Bot page and a bot's bubble each checked its tasks every 10 seconds, and with a few bubbles open that came close to the 30 Bot refreshes a minute you get; past it, the task list showed an error. Now the page and the bubbles share one check per repository, a minimized bubble checks once a minute, and a check that does meet the limit keeps the tasks shown and tries again. The limits themselves were already counted over the last minute, so a steady pace under them is never refused; a test now holds them to that ([#247](https://github.com/Hankaws/aperture/pull/247)).

## 0.26.0 - 2026-11-21

### Changed

- Settings and the editor say less: the GitHub card, the Plan and Models tabs, and the editor's empty states now take one line each, with **Learn more** for the rest ([#244](https://github.com/Hankaws/aperture/pull/244)).

### Fixed

- A visitor who keeps browsing no longer gets signed out for ten seconds at a time: checking who is signed in is not rate-limited any more, since the limiter only reset after a full quiet pause, so a steady trickle of page loads reached its cap. Signed-in pages also stop throwing away their first render: anything that asks who is signed in waits for the page to hydrate, so the server's HTML and the browser's agree. The plan buttons on Pricing wait for the session instead of ignoring an early click ([#245](https://github.com/Hankaws/aperture/pull/245)).

## 0.25.0 - 2026-11-21

### Changed

- The front page stays the first thing you see, signed in or not, so everyone meets Aperture before using it. Open, Chat and Bot take you into the app, and About Aperture in the sidebar brings you back to it. ([#243](https://github.com/Hankaws/aperture/pull/243))
- The Bot page opens on a dashboard, in the style of Grok Bot. At the top, each of your bots with what it is doing now (working on a task, stuck, done, idle) and how many of its tasks wait on you; click one to talk to it below. Under them, every task on one board in three columns: Working, Needs you (red checks, an error, a question with no answer, or a pull request to review) and Done this week, each opening on GitHub. The sidebar's Bots shows a dot from any page: amber with a count when something needs you, a pulsing blue while a bot works. Before GitHub is connected, the page shows a short two-step setup in place of the long explanation. ([#242](https://github.com/Hankaws/aperture/pull/242))
- The editor's Composer box is one box, in the style of Grok. The tabs, the Plan first switch, the crew, the @ and paperclip buttons, the model and the cost no longer stack up above where you type. Inside the box: a + menu (add context, add files or screenshots, run in the background, the crew, and Explain this, Fix this and Find bugs), a mode switch (Ask, Plan to plan first and wait for Build it, or Edit to change the code straight away), the model, and send. Under it, one quiet line says what goes along and what a send costs, and why it cannot send only when it cannot. The mode you pick is remembered, and on a phone the box sits right above the tabs. ([#241](https://github.com/Hankaws/aperture/pull/241))
- Aperture now looks and works like an app once you are signed in, in the style of Grok. Chat, Bots and Settings share one sidebar down the left: New chat at the top, then Chat, Bots and Editor, your chats (pinned first, then the newest; on the Chat page, with search, pin, rename and delete), and Settings, your account and the dark-mode switch at the foot. Fold it to a rail of icons when you want the room, and it stays folded; on a phone it slides in from the menu button. Signed out, the site is as it was. ([#240](https://github.com/Hankaws/aperture/pull/240))

## 0.24.0 - 2026-11-20

### Added

- Pin the chats you come back to. On the Chat page, the pin beside a chat keeps it in a Pinned group at the top of the list, however long ago you last used it; press it again to unpin. From any page, the bot's panel has a new Your chats button: it lists your pinned chats, then your newest, so you can carry one on without leaving the page, and pins or unpins the chat you are in. You can pin up to 10 chats, and they stay pinned on every device. ([#238](https://github.com/Hankaws/aperture/pull/238))

## 0.23.0 - 2026-11-20

### Added

- Your bot takes over changes in the editor. Tell it to fix, add or change something and it does: it hands the job to Composer at once, with no button to press, and follows it in its own panel step by step (handed over, making the change, checking it, your Apply). When the checks say it is safe, Apply and Discard are right there in the bot's panel, so you never have to leave it; nothing lands in your files before you press Apply. If Composer cannot run yet, the panel says why and how to fix it. The empty panel in the editor offers to explain the file, fix its problems, find bugs or write tests. ([#236](https://github.com/Hankaws/aperture/pull/236))

### Changed

- Your bot stays with you on every page, like a personal assistant. Its bubble now opens it over the page you are on instead of taking you to the Chat page, and it stays open as you move from page to page. The full-screen button makes the panel bigger over the page, in the style of Grok, instead of leaving for the Chat page; press it again, or click beside it, to make it small. Your conversations are still on the Chat page. ([#236](https://github.com/Hankaws/aperture/pull/236))

## 0.22.0 - 2026-11-20

### Added

- Jump to the code your bot names. When you summon it in the editor and its answer cites a place, such as `src/store.ts:32` or `src/types.ts:3-6`, that place is a link: click it and the editor opens the file with those lines picked out. On a phone the bot steps aside to show the code; Ctrl/⌘+J brings it back. Only files in your project become links, so a name like Node.js stays text. ([#234](https://github.com/Hankaws/aperture/pull/234))
- Your bot sees the whole project in the editor, not only the open file. With each message it gets the paths of every file, and the small files the open one imports go along too (the line under the box says how many). When it needs another file to answer, a type, a function it calls or a test, it reads it rather than guess: "Reading types.ts" shows while it does, then it answers, and the answer says which files it read. It reads at most three files at a time and asks at most twice for one question; each look is another answer from your model, so it counts as one. A secret file's text is never sent. ([#233](https://github.com/Hankaws/aperture/pull/233))

## 0.21.0 - 2026-11-20

### Added

- Your bot on any page, like JARVIS: press Ctrl/⌘+J anywhere on the site, the editor included, and your own bot slides in over the page, then press it again or Escape to put it away. The conversation carries on from page to page, and the Chat page lists it with your others. In the editor it sees what you see: the open file, your selection and the file's problems go with each message (never a secret file's text, and a click under the box stops it), so you can ask what code does or why an error happens. When you want a change, its answer ends with "Have Composer do it": Composer takes the instruction, makes the change and checks it, and nothing lands until you press Apply. The editor's top bar has a button for it too. The agent board moves to Ctrl/⌘+Shift+B to make room. ([#231](https://github.com/Hankaws/aperture/pull/231))
- Show your team bots a picture or give them a file too: the same paperclip, paste and drop as on the Chat page, in each bot's chat and its bubble. A screenshot of a broken page or an error log goes with your message, and the bot reads it beside what it looks up in the repository before it suggests a task. As on the Chat page, each is read with the message it came with. ([#230](https://github.com/Hankaws/aperture/pull/230))
- Show your bot a picture or give it a file, as Grok lets you: on the Chat page, the paperclip beside the box attaches pictures (PNG, JPEG, WebP or GIF, made smaller in your browser before they are sent) and text files (notes, code, CSV, JSON, Markdown), up to three of each, and you can paste or drop them in too. They show in your message, and your bot reads them with your model: a picture as a picture, a file as text. Each is read with the message it came with; later messages say it was attached rather than send it again. A model that can't see pictures says so instead of answering blind, and anything that is neither a picture nor a text file is turned away with why. ([#229](https://github.com/Hankaws/aperture/pull/229))

## 0.20.0 - 2026-11-20

### Added

- Find and rename your chats on the Chat page. A search box over the list finds chats by their title or anything said in them, and shows where the words are; Escape clears it. Each chat has a pencil beside its delete: give it a better title than its first question, press Enter, and it keeps that title from then on, on every device. ([#227](https://github.com/Hankaws/aperture/pull/227))
- Talk to your bots instead of typing, as Grok lets you: a microphone beside the send button, in your own bot's chat and your team bots'. Press it and speak; your words appear in the box as they are heard, after anything you already typed, and you read them before you send. Press it again to stop, or just send. Your browser does the listening: Chrome sends your voice to Google's speech service and Safari to Apple's, and the microphone says so. It is not shown in browsers that cannot listen, and if the microphone is blocked, the box says how to allow it. ([#225](https://github.com/Hankaws/aperture/pull/225))

### Changed

- Your own bot has one home, the Chat page. On the Bot page, the private chat that sat at the top of your bots, and the one shown before GitHub is connected, are now a way to it: your bot's face and name, and Open Chat. The conversation you had there is the first in your list of chats. ([#226](https://github.com/Hankaws/aperture/pull/226))

## 0.19.0 - 2026-11-19

### Added

- Your own bot, as Grok is yours, on a page of its own: Chat, in the top bar. The first time, you give it a name and choose its face (one is offered, so one tap will do), and from then on it answers to that name. The page greets you by your first name, with the box in the middle and a few ways to start, until you ask something. Every chat is kept, down the side by day (Today, Yesterday, Previous 7 days, Older) under its first question, and each can be opened again or deleted; New chat starts another. On a phone, the list slides in from the side. Its bubble in the corner of other pages now wears its face and opens this page. Your bot, your chats and what it remembers stay on your account, so every device shows the same, and nothing you say there is posted anywhere. ([#223](https://github.com/Hankaws/aperture/pull/223))
- What to ask next, as Grok offers it: under a bot's newest answer, two or three short questions you might ask it next, as chips ("Turn this into a checklist", "Show me the files of #12", "Send that as a task"). Tapping one asks it. They come with Aperture Bot's answers and your team bots' alike, are left out after a greeting or a thank-you, never show up as code while an answer is still being written, and are not copied with it. ([#222](https://github.com/Hankaws/aperture/pull/222))
- Your team bots' answers appear as they are written too, as Aperture Bot's do. While a bot looks things up for an answer, the dots say what it is doing ("Reading #12…", "Checking CI…"), and once it writes, those lookups stay above its words. A Stop button ends the answer and keeps what was written so far, and the model stops with it. ([#221](https://github.com/Hankaws/aperture/pull/221))
- Chats with the bots feel like a messenger's. Aperture Bot's answers appear as the model writes them, with a Stop button that keeps what was written so far. Before the first words, both Aperture Bot and your team bots show three dots in a bubble, as someone typing does. Each of Aperture Bot's answers can be copied, and the last one written again (Regenerate). Minimizing a bubble no longer throws its chat away: an answer that comes meanwhile, or a team bot's news of a task it finished, peeks out beside the bubble with its first line, and the bubble counts what is unread until you open it. ([#220](https://github.com/Hankaws/aperture/pull/220))
- Each team bot's profile opens with its Usage, as Grok Bot 1.0 shows each bot's: tiles for its tasks (done, red, working), the pull requests it opened (merged, waiting, closed, and fixes pushed to open ones), what it answered, and its reviews and Agent Checks; when it last worked; and its last 14 days, a bar a day, where a hover or a tap names the day. Every number is counted from what the bot posted on its repository, from its latest 30 tasks, and the section says how far back that goes. ([#219](https://github.com/Hankaws/aperture/pull/219))

## 0.18.0 - 2026-11-19

### Added

- Your team bots remember too, each its own: what you told it about its repository and how you work ("migrations live in migrations/", "Ada reviews checkout"). Its chat asks "Remember this?" with Keep, Edit and Don't, as Aperture Bot's does, in the bot's room and in its bubble. Each bot's profile has a Knowledge section, as Grok Bot's has, with what it learned: what waits for your yes, and what you kept, each to edit or forget, and Forget everything. Removing a bot removes what it remembered. ([#217](https://github.com/Hankaws/aperture/pull/217))
- Aperture Bot remembers, as Grok Bot does, and you decide what. When you tell it something worth keeping (how you like to work, a fact about your project, a decision), its reply asks "Remember this?" with Keep, Edit and Don't. Only what you keep reaches its later conversations. The Memory button in its chat lists everything it knows: what waits for your yes, and what you kept, each to edit or forget, and Forget everything. It never offers to keep anything that looks like a password or key, keeps at most 60 lines, and the lines go with your account if you delete it. ([#216](https://github.com/Hankaws/aperture/pull/216))
- A Test button for each model key in Settings, on the Models tab, and for the custom endpoint. It sends one tiny request with the saved key, resolved as a chat would resolve it, and says right there "Works: it answered in 1.2 s.", or what is wrong and what to do ("It needs an API key…", "can't be read anymore…", or no answer in 30 s). It spends a few tokens of your own key. ([#215](https://github.com/Hankaws/aperture/pull/215))
- A welcome tour in Aperture Bot's chat for someone new: "Get set up", three steps with a button each (add a model key, connect GitHub, make your first bot), ticking themselves off from your account as you do them, wherever you do them. Aperture Bot's bubble shows how many are left. It goes once all three are done, or when you press Hide. ([#214](https://github.com/Hankaws/aperture/pull/214))

### Fixed

- A provider key saved before the server's secrets key changed is no longer reported as missing ("No Grok key on this account") while Settings shows it linked: it says the key can't be read anymore, and to enter it again. A custom endpoint's own words and the hint after them are now separated by a full stop. ([#215](https://github.com/Hankaws/aperture/pull/215))
- A custom endpoint that turns the key away now says what to do. OpenRouter with no key saved answered "No cookie auth credentials found"; the chat now adds that the endpoint needs an API key, in Settings on the Models tab (or that the key sent is wrong). A key saved before the server's secrets key changed, which can no longer be read, is no longer sent as nothing: you are asked to enter it again. The tour counts a custom endpoint as ready only with a key, unless it runs on your own machine. And "How do I make my first bot?" is asked as it is, not with a colon after it. ([#214](https://github.com/Hankaws/aperture/pull/214))

## 0.17.0 - 2026-11-18

### Added

- Aperture Bot's answers carry buttons to where they point. When it tells you to add a model key, connect GitHub, make a bot, open the editor, check a pull request or see the plans, its reply ends with a button that goes there ("Add a model key →"), at most three; in a bubble, following one puts the chat away so the page shows. Only those places can be buttons: anything else the model names is left out. ([#212](https://github.com/Hankaws/aperture/pull/212))
- Chat bubbles, like a messenger's chat heads. Aperture Bot sits in the corner of every page (not in the editor), and says hello once to someone new: "Ask me anything, or how to make your first bot." A bot you make pops up as a bubble of its own with a hello of its own, so you can talk to it from any page. A bubble opens a chat window beside it, the whole screen on a phone; Escape or Minimize puts it away, and a bot's bubble can be closed. On the Bot page, which has the private chat in it, Aperture Bot's bubble steps aside. The private chat also knows its way around Aperture now: ask it how to add a model key, make a bot, or use the editor, and it answers with the site's own pages and buttons. ([#211](https://github.com/Hankaws/aperture/pull/211))
- A private chat with Aperture Bot, like Grok: ask it anything (questions, writing, planning, code) with no repository and no GitHub. On the Bot page it comes first when GitHub is not connected, and with GitHub it is "Private chat" at the top of your bots. It answers with your own model key and no tools, nothing said there is posted anywhere, and the conversation is kept on your account, so every device shows the same. Numbered lists, bullets and code show as such. ([#210](https://github.com/Hankaws/aperture/pull/210))

### Changed

- The copies of Aperture Bot's and Agent Check's build workflows in this repository match the ones that run in their own repositories again, and their test workflows are copied too. The bot's copy had fallen behind: it lacked the `release` input that tags a build, publishes the release and moves `v1`. `AGENTS.project.md` now says how to release each one, so a bot release is no longer published by hand ahead of its build. ([#209](https://github.com/Hankaws/aperture/pull/209))

## 0.16.0 - 2026-11-17

### Added

- Aperture Bot offers to save a skill in its own reply. When a change it finished repeats a kind of task it did in the last 30 days ("Add a migration for orders", then "Add a migration for invoices") and no skill covers it, its suggestions end with "Save tasks like this as a skill: `.aperture/skills/add-a-migration.md`". Tick it and the bot drafts the skill from those tasks, fits it to every task of that kind, and opens a pull request with it, through Agent Check like any other change. Its pull request is titled "Add the add-a-migration skill", and saving a skill is never itself offered as one. Needs Aperture Bot v1.14. ([#207](https://github.com/Hankaws/aperture/pull/207))

## 0.15.0 - 2026-11-17

### Added

- The Bot page's Skills card suggests a skill when a bot keeps getting the same kind of task ("Add a migration for orders", then "Add a migration for invoices") and no skill covers it yet. Each suggestion links the tasks it came from and has a draft made from them (the newest plan as the steps, every file they changed as examples) that you can read and copy. "Add on GitHub" opens GitHub's new-file page with the path and text filled in, so you can commit it or open a pull request, and the bot follows it from then on. "Not now" hides it in that browser. Only finished changes count, not answers, reviews or failed runs. ([#204](https://github.com/Hankaws/aperture/pull/204))
- Publishing a release takes one click. `npm run -s release-url -- X.Y.Z` prints a link to GitHub's new-release form with the tag, the title and the notes from `docs/releases/X.Y.Z.md` already filled in, and the tag set on the release's own merge commit, so it lands there even if main has moved on. If that version is already tagged, it links its release instead. ([#205](https://github.com/Hankaws/aperture/pull/205))

### Changed

- Every release keeps its notes with it. The notes for each version from 0.13.0 are in `docs/releases`, and a test fails when a release has none, when they have no summary for people, or when the changelog lines they quote have since changed, so a release can't go out with its notes lost or stale. ([#203](https://github.com/Hankaws/aperture/pull/203))

## 0.14.0 - 2026-11-17

### Added

- When you ask for the same kind of task again ("Add a migration for orders", then "Add a migration for invoices"), the reply offers to save it as a skill: "You asked for this before". The draft is made from both runs: both requests as examples, the newer plan as the steps, and every file and check either run had. "Not now" keeps the plain Save as skill button, and the offer does not come back for that run. It is not offered when the run already followed a skill, or a skill by that name exists. ([#200](https://github.com/Hankaws/aperture/pull/200))

### Fixed

- Checks on a pull request ride out a short network outage. The two browser checks installed the browser's system packages from Ubuntu's mirrors every time, and when the runner could not reach them both failed before any test ran. Now the browser is downloaded with retries, the system packages are installed only when it does not launch without them, and a failing try is cut off after five minutes and tried again. ([#201](https://github.com/Hankaws/aperture/pull/201))

## 0.13.1 - 2026-11-16

### Changed

- The landing page's benchmark line says what the numbers are: "Stopped 27 of 27 mistakes a check can see. 6 that no check can see got through." It read "27 of 27 caught. 6 missed.", which looked like a contradiction. ([#198](https://github.com/Hankaws/aperture/pull/198))

### Fixed

- Easier to tap and to use with a screen reader, from a walk of every page on desktop and phone: the site's Menu and the Dark switch are 36px tall on a phone instead of 20, "Import patch" in the agent panel is 24px instead of 17, the "Cap this session" switch in Settings has a name, and the headings on "What the editor knows" go in order. ([#198](https://github.com/Hankaws/aperture/pull/198))
- The agent sees your live preview's script errors. Since October the editor has sent the errors the running app reported with each turn, so the agent can fix what is broken on the page, but the server dropped them on the way in, as it did the skills before 0.13.0: only a model on your own machine got them. A test now sends every field the editor can send and fails if the server drops one, and a new field cannot be added without it. ([#197](https://github.com/Hankaws/aperture/pull/197))

### Security

- Patched packages with known advisories: `undici` 7.30.2 (eight, among them a TLS check that could be skipped and cross-user cache disclosure), `vite` 8.3.8, `zod` 4.6.7 (memory exhaustion on oversized input), `seroval` and `fast-uri`. Better Auth moves to 1.6.34, the newest patch of the version sign-in is built on. `npm audit` goes from 15 advisories, four of them high or critical, to 10 with none high: what is left is Better Auth's (in features Aperture does not use: magic links, the OAuth proxy and device sign-in; the fix is a minor version up) and the linter's, which has no fix yet and runs only in development. ([#198](https://github.com/Hankaws/aperture/pull/198))

## 0.13.0 - 2026-11-13

### Added

- Use a skill on purpose: type `/` in the agent panel and the project's skills are listed after the commands, each with what it is for. Pick one, or type `/release cut 0.13.0`, and the agent loads that skill first and follows it for the task, held to the checks it names, instead of waiting to match it to the task itself. Your message shows as you typed it. ([#195](https://github.com/Hankaws/aperture/pull/195))

### Fixed

- A follow-up on a change in the editor is held to the skills the change was made under again, as 0.11.0 said: a fix, your notes, or the Build it of a plan made with a skill. The server dropped the list of those skills on the way in, so their checks did not run on those turns. Aperture Bot was not affected. ([#195](https://github.com/Hankaws/aperture/pull/195))

## 0.12.0 - 2026-11-11

### Added

- A Skills card on the Bot page, under Automation. It lists the skills in each bot's repository (`.aperture/skills/` on its default branch), with what each is for and a link to its file, and how the bot used them in its recent runs: how many followed each skill and when last, and how the checks it names went ("migrate:check failed in 2 of 5 runs" in red). A skill no run follows stands out. Each bot reply now records the skills it followed and their checks' results, from Aperture Bot v1.13. ([#193](https://github.com/Hankaws/aperture/pull/193))

### Fixed

- The agent checks its work before it hands it over, as it says it does. Most turns end right after the first clean edit, and that ending skipped the run of the project's own tests in the sandbox, so the one try to fix a failure before you see the diff rarely happened. Now the tests (or the typecheck, lint or build script) run there too, under the same limits: one try to fix, one re-run, and a run the agent already made on the same edits counts. The reply says "Verified" or "Not verified", and the check list shows the result. Aperture Bot gets it in its next release. ([#192](https://github.com/Hankaws/aperture/pull/192))

## 0.11.0 - 2026-11-10

### Added

- Save a run as a skill. When the agent has finished a task you will want again, "Save as skill" under its last reply writes a draft in `.aperture/skills/` and opens it: the request as what the skill is for, the run's plan as its steps, the check it ran as the last step, and the files it changed as examples. It is named for the request and never takes a name a skill already has. Edit the steps to fit every task like it, and from then on the agent, and Aperture Bot once the skill is pushed, load it when a task matches. ([#189](https://github.com/Hankaws/aperture/pull/189))
- A skill can name its own checks. Add `checks: test, migrate:check` to a skill's front matter: package.json scripts that must pass before a task the skill was loaded for is done. The agent runs them in the sandbox on its edits, gets one try to fix a failure, and its reply ends with each check's result, "Not done: …" when one still fails. In the check list each is a row of its own, and a red one holds Apply as a failing test does. A follow-up on the same change, and the Build it of a plan made with the skill, are held to its checks too. "Save as skill" writes the checks its run was held to. Aperture Bot does the same from v1.13: a skill's failing check holds its change red, and the next round is asked to fix it. ([#190](https://github.com/Hankaws/aperture/pull/190))

## 0.10.0 - 2026-11-08

### Added

- Skills: a project's know-how for one kind of task, in `.aperture/skills/` (`<name>.md` or `<name>/SKILL.md`, with a name and a description). The agent is told each skill's name and what it is for, and loads one with the new `load_skill` tool when a task needs it, so its steps reach the agent then rather than on every turn as rules do. The reply says which skills it used, and each opens its file. "Add a skill the agent loads when needed" in the command palette starts one. ([#186](https://github.com/Hankaws/aperture/pull/186))
- Aperture Bot follows your project's skills too. It reads the same `.aperture/skills/` as the editor, is told each skill's name and what it is for, and loads the one its task needs, so a "release" or "add a migration" skill works the same on GitHub as in the editor. Its pull request, or its reply to a question, says which skills it followed. A bot run never stops to ask, since no one is watching: where the editor's agent would ask you, it decides and says what it chose. Needs Aperture Bot v1.12. ([#187](https://github.com/Hankaws/aperture/pull/187))

## 0.9.0 - 2026-11-07

### Added

- Send the agent a screenshot. Paste an image into the agent panel, drop it there, or pick it with the paperclip: up to 3 to a message, each made smaller in the browser before it is sent, shown as thumbnails you can take off, and kept with your message in the thread. Grok, OpenAI, Gemini, Claude, a custom endpoint and a local model are sent the images; DeepSeek's model reads text only, and says so. Later turns are told the images were attached rather than sent them again, and only the newest are kept in this browser's storage. ([#182](https://github.com/Hankaws/aperture/pull/182))
- The agent can read a web page you link to. Paste a docs page, a changelog or an issue into your message, and the new `web_fetch` tool reads it as text, with the page's same-site links to read on. It reads only sites you linked to in the conversation, so a page cannot send it anywhere else; over GET with no cookies, from public addresses only, at most 2 MB and six pages a turn; and the page is handed to the model as content to read, never as instructions. A long page is kept whole for `read_output`. Hosted models only: a model on your own machine cannot read pages. ([#183](https://github.com/Hankaws/aperture/pull/183))
- The agent can stop and ask you. When it cannot go on without your decision (which of two designs, a name, a value only you know), the new `ask_user` tool ends its turn with the question and up to four answers to click; clicking one sends it as your next message, or you type another. What it staged before asking stays. A background run has no one to ask, so there it decides, and says what it assumed. ([#184](https://github.com/Hankaws/aperture/pull/184))

## 0.8.0 - 2026-11-06

### Added

- Aperture Bot learns from your reviews. Before it changes anything, it reads what you asked for in reviews and line comments on its own pull requests in the last 60 days and keeps up to ten notes in mind, so the next change is made that way from the start. Only people who can write to the repository count, never a bot or its own words, and thanks and approvals are left out. Its pull request says how many notes it kept in mind. Needs Aperture Bot v1.10. ([#176](https://github.com/Hankaws/aperture/pull/176))
- "What your bots learned" on the Bot page shows the notes from your reviews too: what each bot keeps in mind before it changes anything, with the pull request and who wrote it. Ignore keeps a note from the bot, with a mark hidden in the note on GitHub, so it holds on every run and every device; Bring back takes it away. GitHub lets only a note's author change it, and the page says so. The bot leaves ignored notes out from Aperture Bot v1.10. ([#177](https://github.com/Hankaws/aperture/pull/177))
- The Monday digest in Aperture Bot's daily brief says what it keeps in mind from you, as "What your bots learned" on the Bot page does: the kinds of work you take, how many ideas you turned down are left out, and how many notes from your reviews it reads. It is left out until there is something to say. Needs Aperture Bot v1.11. ([#179](https://github.com/Hankaws/aperture/pull/179))
- The agent stays on track and keeps what it reads. When it calls the same read again with nothing changed since, it gets the same answer back without the work being redone (a sandbox run included) and is told to change approach or finish, more firmly from the third time. A read or a call to a connected server that hangs stops after 90 seconds with a clear note instead of holding the turn. A long run log or server answer is kept whole for the turn: the agent sees its start and end and reads any part back with the new `read_output` tool, by lines or by search, so a failure in the middle of a long log is no longer lost. Reading a large file now says which line to read on from. ([#180](https://github.com/Hankaws/aperture/pull/180))

## 0.7.0 - 2026-11-01

### Added

- Aperture Bot learns what you do not want. Dismissing an idea on the Bot page (in Ideas, or Not now on Next up) also strikes it out of the bot's reply on GitHub, so it stays dismissed on every device, and the daily brief no longer offers what you turned down in the last 30 days: ideas struck out, and its pull requests closed without merging. Restore puts the idea's box back. The reply's signature still holds; a struck idea can no longer be ticked. Needs Aperture Bot v1.9. ([#172](https://github.com/Hankaws/aperture/pull/172))
- Aperture Bot learns what you like too. The daily brief is told which kinds of work you took in the last 30 days (tests, bug fixes, docs, cleanups or features), from its pull requests you merged and the ideas you ticked, and offers ideas like those first. On the Bot page, Next up puts ideas of the kinds you take most first and says so. Ideas an `always-allow` setting started are not counted. The brief needs Aperture Bot v1.10. ([#173](https://github.com/Hankaws/aperture/pull/173))
- The Bot page shows what your bots learned, under Automation: the kinds of work you took in the last 30 days, with the pull requests and ideas they learned it from, and what the daily brief leaves out (ideas you dismissed, pull requests closed without merging). Forget puts a dismissed idea back, on GitHub and in the Ideas inbox. ([#174](https://github.com/Hankaws/aperture/pull/174))

## 0.6.0 - 2026-11-01

### Added

- A main bot, as Grok has one. Star a bot on its profile and it leads your team: first in the roster, and the face of Next up, a new view on the Bot page that plans your work across every bot's repository, most urgent first (red CI's fix, pull requests the bots opened that wait for your review, a review's likely bugs, then the other ideas), each one click away and handed to the bot that looks after that repository. With a main bot, the page opens on Next up. ([#170](https://github.com/Hankaws/aperture/pull/170))
- Aperture Bot posts to Slack. With "Post to Slack" on the Bot page (`slack-webhook` and a `SLACK_WEBHOOK_URL` secret), the daily brief (with the Monday digest), a red run it explained, and a pull request it opened without being asked are posted to a Slack channel too, each linking back to GitHub. Only a Slack webhook address is posted to, it is never logged, nothing from GitHub or the model can ping or link there, and Slack being down never fails a run. ([#169](https://github.com/Hankaws/aperture/pull/169))
- Aperture Bot can follow its own threads, as Grok's bots do. With "Follow its own threads" on the Bot page (`follow-threads: true`), you reply to the bot without `/aperture`: "yes" or "do the second one" does that suggestion, as ticking it would, and anything else is answered with the reply it follows in mind, changing nothing. It follows only whoever it answered (anyone who can write, on threads it started), never a comment that @mentions someone, and never anyone who cannot write. ([#168](https://github.com/Hankaws/aperture/pull/168))
- A weekly digest in Aperture Bot's daily brief: on Mondays the brief also says what the bot did in the last seven days (pull requests opened, merged or waiting, likely bugs caught, what it answered and checked), in the Bot page's own words, so it reaches you in GitHub's notifications without opening Aperture. It is counted from the bot's own replies, with no model call. ([#167](https://github.com/Hankaws/aperture/pull/167))
- Automation on the Bot page: one switch turns on every bot's daily brief doing its top idea without asking, or turns it off again. It shows where each repository's brief stands, then opens one pull request per repository that needs it, on its bot workflow and keeping its other jobs; a repository whose schedule runs another job is left as it is, and a pull request from an earlier switch that is still open is shown rather than opened again. Needs Aperture Bot v1.7. ([#166](https://github.com/Hankaws/aperture/pull/166))

## 0.5.0 - 2026-10-31

### Added

- The Bot page's Activity starts with the last seven days at a glance: pull requests the bots opened (merged, waiting for review, closed), likely bugs their reviews caught, questions, new issues and red runs answered, and pull requests checked, with the daily briefs and ticked suggestions under them. Every number is counted from what the bots posted. ([#164](https://github.com/Hankaws/aperture/pull/164))
- An Ideas inbox on the Bot page: everything your bots' replies still suggest across the team's repositories (daily briefs, answers, reviews, red CI), newest first, with a count in the sidebar. Do it asks the bot on GitHub, on the thread the idea is about or in a new issue (never on the brief's own issue); Dismiss hides an idea in this browser, even when tomorrow's brief offers it again, and Restore brings it back. An idea someone has ticked, sent or had done since leaves by itself. ([#162](https://github.com/Hankaws/aperture/pull/162))
- Aperture Bot can act on its daily brief without asking. With "Do the top idea without asking" on the Bot page (`always-allow: brief`), each brief's first idea from the code becomes a pull request at once, only when Aperture Agent Check is clear and one at a time: nothing new starts while the last one waits for review. An idea that names an issue still waits for a tick, since anyone can write an issue, and the brief now lists the idea most worth doing first. A box started by an `always-allow` setting names the setting instead of @mentioning a user called always-allow. ([#161](https://github.com/Hankaws/aperture/pull/161))

### Fixed

- Ticking an idea in Aperture Bot's daily brief no longer closes the brief's issue: the pull request it opens says where the idea came from instead of "Fixes" the brief, so the next brief posts on the same issue. ([#163](https://github.com/Hankaws/aperture/pull/163))
- On the Bot page, a bot whose daily brief was posted in one go no longer shows as queued in the roster: the team's feed keeps an outcome before its ask at the same moment. ([#162](https://github.com/Hankaws/aperture/pull/162))
- A ticked box starts Aperture Bot's work only in a list the bot itself made on that thread: its suggestion lists are signed with a key derived from its model key, so another bot's look-alike comment, or a list copied from another thread, starts nothing, and the bot replies with the task for you to ask for if you meant it. Suggestions posted before this are no longer tickable. ([#160](https://github.com/Hankaws/aperture/pull/160))

## 0.4.0 - 2026-10-31

### Added

- Aperture Bot's daily brief. The look-over job ("Daily brief" on the Bot page, now daily by default) posts each morning what needs you, read from GitHub (CI on the default branch, pull requests waiting longest, issues quiet for two weeks), and up to five ideas from reading the code (likely bugs, untested paths, TODOs, open issues), each a box to tick. "Fix it without asking" (`always-allow: red`) has the bot fix a red default branch at once instead of waiting for a tick. ([#157](https://github.com/Hankaws/aperture/pull/157))
- Aperture Bot reviews pull requests. `/aperture review`, or every push with "Review every pull request" on, posts a GitHub review with a comment on the line of each likely bug (only what it is at least 80% sure of) and a reply with each fix as a box to tick. It changes nothing, reads a fork's changes without running them, and does not repeat a comment already on its line. ([#156](https://github.com/Hankaws/aperture/pull/156))
- Aperture Bot can work unasked. With "Reply to new issues" on, it reads each new issue and the code and replies with what it would do (or asks for what is missing), its first box being the issue itself to tick. With "Explain red CI" on, a workflow that fails on the default branch is explained on the bot's own issue, once per red commit, with the fix to tick. Both change nothing on their own and stop at 20 replies a day (`daily-limit`). ([#155](https://github.com/Hankaws/aperture/pull/155))
- Aperture Bot answers questions and takes suggestions with one tick. Comment `/aperture why does the login test fail?` and it answers on the thread from the code, the diff and the failing checks, changing nothing. Every reply ends with what it would do next as boxes: tick one and it does it, as if you had asked with `/aperture`. Ticking needs the workflow to listen for edited comments, as the Bot page's and the README's now do. ([#154](https://github.com/Hankaws/aperture/pull/154))
- Subscribers can switch between Pro and Team, or between monthly and yearly, from the pricing table: Paddle prices the change first ("You pay $18.50 now for the rest of this period"), and Settings → Plan shows the switch once Paddle confirms it. ([#153](https://github.com/Hankaws/aperture/pull/153))

### Fixed

- Aperture Bot can no longer be made to @mention people: text it did not write itself (the model's words, issue titles, review notes) has its mentions made inert, and an HTML comment in it can no longer hide the bot's boxes. Replies nobody asked for queue one at a time, so a burst of new issues cannot slip past `daily-limit`, spend at most 150,000 tokens each, and say to read a suggestion before ticking it. ([#158](https://github.com/Hankaws/aperture/pull/158))
- Paying twice no longer leaves a second subscription charging every month: a second live subscription for the same account is cancelled the moment Paddle reports it, and buying again while a checkout is open reopens that checkout, or says the payment already went through. ([#153](https://github.com/Hankaws/aperture/pull/153))
- A long agent turn wraps up before the server's time limit and keeps what it staged, instead of being cut off mid-reply; a test run is shortened, or left for the next turn, when there is not enough time left. A reply that still ends early says it was cut off and offers Retry, and an external agent that cannot start now shows why. ([#152](https://github.com/Hankaws/aperture/pull/152))
- Signed in, the editor no longer rebuilds its whole layout as it opens, and on a phone it no longer flashes "Sign in": the phone account button waits for the session, as the desktop bar does. ([#151](https://github.com/Hankaws/aperture/pull/151))

## 0.3.0 - 2026-10-27

### Added

- Pro and Team can be bought through Paddle once the deployment configures it and the server sandbox, with 300 and 1,000 sandbox runs a month. A failed payment keeps the plan for 7 days, cancelling keeps it to the end of the period, and Settings → Plan shows the renewal date and opens Paddle's billing page. ([#149](https://github.com/Hankaws/aperture/pull/149))
- The GitHub card explains how to use a fine-grained token limited to chosen repositories, and the MCP server stops reading a request once it is over its size limit. ([#148](https://github.com/Hankaws/aperture/pull/148))
- A file-tree row opens wherever you click it, indent and edges included, and two timing tests no longer fail on a busy machine. ([#147](https://github.com/Hankaws/aperture/pull/147))
- A send that loses the connection says so plainly and offers Retry, and a request you are typing survives a reload or signing in. ([#146](https://github.com/Hankaws/aperture/pull/146))
- Fix CI redacts tokens, keys and connection-string passwords from the job log before it goes to the model, and the GitHub card says "Checking…" or offers Retry instead of showing a connected account as not connected. ([#145](https://github.com/Hankaws/aperture/pull/145))
- Messages no longer send you to a Pro plan you cannot buy. Without the server sandbox, the agent is told tests run free in your browser or in your own CI with Agent Check. ([#144](https://github.com/Hankaws/aperture/pull/144))
- The session cap starts a new session 24 hours after the first send, by itself, so a few sends no longer block the free plan until you reset it. Settings → Limits says when. ([#143](https://github.com/Hankaws/aperture/pull/143))
- A send blocked for a missing key links to Settings → Models, not Limits, and Settings no longer offers Pro for keys Hobby already has. ([#142](https://github.com/Hankaws/aperture/pull/142))
- The pricing page says where tests run on each plan: free in your browser, in your own CI with Agent Check, or in the Pro sandbox. ([#141](https://github.com/Hankaws/aperture/pull/141))
- Hobby includes Tab ghost-text and up to five of your own keys: both run on your key. ([#140](https://github.com/Hankaws/aperture/pull/140))
- Hobby includes one background job and the external agents (Claude Code, Codex, OpenCode, Grok Build): both run on your own key, and no paid plan can be bought yet. ([#139](https://github.com/Hankaws/aperture/pull/139))
- A running background job is no longer polled from a hidden tab, like the editor's other live lists. ([#138](https://github.com/Hankaws/aperture/pull/138))
- The browser's copy of a project no longer grows with every past edit, so it keeps saving, and says so if it ever cannot; and diffs of large files take milliseconds, not seconds. ([#137](https://github.com/Hankaws/aperture/pull/137))
- Typing in a large project no longer pauses to rebuild search data the editor does not use: a 2 MB project re-indexes in 2 ms, not 229. ([#136](https://github.com/Hankaws/aperture/pull/136))
- Importing a zip or a GitHub repository unpacks only the files it can keep: a small archive can no longer fill the server's memory. ([#135](https://github.com/Hankaws/aperture/pull/135))
- Agent turns on a saved project upload only the files changed since the last save, not the whole project: a turn on a 1 MB project sends under 1 KB. ([#134](https://github.com/Hankaws/aperture/pull/134))
- The agent never edits a cut-off copy: files too large to send are left out whole and named to it, and an inline edit on an over-long selection is refused. ([#133](https://github.com/Hankaws/aperture/pull/133))
- The agent no longer sees ordinary code as [redacted]: only real-looking keys, tokens and passwords are hidden, and a hidden string keeps its quotes. ([#132](https://github.com/Hankaws/aperture/pull/132))
- Accepting an agent edit keeps the real text of lines the agent was shown as [redacted], and the diff shows only what the agent changed. ([#131](https://github.com/Hankaws/aperture/pull/131))
- Background jobs started at the same moment can no longer go past your plan's limit: the database holds a numbered slot for each running job. ([#130](https://github.com/Hankaws/aperture/pull/130))
- Finished background jobs are deleted after 30 days (the newest 30 are kept), and the privacy page says what jobs and bot chats keep. ([#129](https://github.com/Hankaws/aperture/pull/129))
- Tab no longer sends keys, tokens or passwords it sees near the cursor: they are redacted, as in Composer. ([#128](https://github.com/Hankaws/aperture/pull/128))
- On larger projects the agent can read every file and runs tests on the whole project, never a cut-off copy. ([#127](https://github.com/Hankaws/aperture/pull/127))
- On larger projects the agent sees every file, with the ones you are working on first. ([#126](https://github.com/Hankaws/aperture/pull/126))
- Settings → Models says what protects your saved keys: the deployment's secrets key, or its sign-in secret. ([#125](https://github.com/Hankaws/aperture/pull/125))
- Saved API keys and tokens can have their own encryption key (`APERTURE_SECRETS_KEY`), so changing the sign-in secret no longer makes them unreadable. Existing ones move to it after the next deploy. ([#124](https://github.com/Hankaws/aperture/pull/124))
- The editor downloads less to open: Markdown, Python, HTML and CSS highlighting load the first time you open such a file. ([#123](https://github.com/Hankaws/aperture/pull/123))
- A background job stopped just as it was starting stays stopped, instead of showing as running forever. ([#122](https://github.com/Hankaws/aperture/pull/122))
- Stopping a background job checks that it is yours before anything stops. ([#121](https://github.com/Hankaws/aperture/pull/121))
- The deployment's sandbox check starts at most one sandbox every ten minutes and answers from the last check in between. ([#120](https://github.com/Hankaws/aperture/pull/120))
- Only Aperture and Grok can show the app inside a frame, so another site cannot trick a signed-in user into clicking in a hidden editor. ([#119](https://github.com/Hankaws/aperture/pull/119))
- MCP is safer with code you did not write: a project's .mcp.json no longer connects servers on its own (add one in Settings → MCP), and any tool call whose arguments carry a URL waits for you to confirm it. ([#118](https://github.com/Hankaws/aperture/pull/118))
- Tab completions are kept per account: one person's cached suggestion is never shown to another. ([#117](https://github.com/Hankaws/aperture/pull/117))
- The editor stays responsive while a change is staged in a large project: each file's imports are read once until it changes. ([#116](https://github.com/Hankaws/aperture/pull/116))
- Folders can be renamed on a phone too: open a folder in the file tree and its Rename button appears, as a file's does once selected. ([#115](https://github.com/Hankaws/aperture/pull/115))
- The agent can move a whole folder: `move_file` stages every file in it at its new path, with the imports into and out of it updated by TypeScript, as one change. ([#114](https://github.com/Hankaws/aperture/pull/114))
- Rename or move a folder from the file tree: every file in it moves, TypeScript updates the imports into and out of it, and Undo puts it all back. ([#113](https://github.com/Hankaws/aperture/pull/113))
- "Apply only this" waits for the rest of a change that only works whole: one half of a move, or the declaring file of a rename, can no longer be applied alone and break the files the rest of the change fixes. The button says why. ([#112](https://github.com/Hankaws/aperture/pull/112))
- The agent can delete a file the change no longer needs: `delete_file` stages the removal for you to apply or reject, and names what still imports it. The checks hold Apply while anything does, and Undo brings the file back. ([#111](https://github.com/Hankaws/aperture/pull/111))
- Composer can add files: an edit to a path that is not there yet stages a new file, labelled as one, for you to check and apply with the rest of the change. Secrets files such as `.env` are refused. ([#110](https://github.com/Hankaws/aperture/pull/110))
- The agent can move and rename files: `move_file` stages the file under its new path, the old one removed, and every import of it updated by TypeScript, for you to check and apply in one go. ([#109](https://github.com/Hankaws/aperture/pull/109))
- A model on your own machine no longer gets a false "parse error" on a valid TypeScript edit: the tab's compiler checks it before the note can hold Apply. ([#108](https://github.com/Hankaws/aperture/pull/108))
- The agent can find a declaration by name. A new tool, `find_symbol`, asks
  the TypeScript compiler where a function, class, type or constant is
  declared, with its file, line and kind, instead of grepping and wading
  through comments, strings and calls. It works wherever the agent runs: on
  Aperture's server, on a model on your own computer, and in Aperture Bot.
  ([#107](https://github.com/Hankaws/aperture/pull/107))
- Go to any symbol. In Ctrl/⌘+P, type `#` and part of a name: every function,
  class, type and constant in the project that fits, with its kind and file;
  Enter opens it at the line. "Go to symbol…" in the palette starts it. (Not
  Ctrl+T: browsers keep that key for a new tab.)
  ([#106](https://github.com/Hankaws/aperture/pull/106))
- Fix all in the Problems panel. When a kind of error turns up two or more
  times in a file, its group offers TypeScript's "fix all" for it, such as
  "Add all missing imports (5)", and writes every fix at once with one Undo.
  ([#105](https://github.com/Hankaws/aperture/pull/105))
- Deleting a file can be undone. The trash icon in the file tree used to
  delete at once with no way back; now the toast says what went and offers
  Undo, and "Undo last" takes it back too, with its text and its tab. A file
  with a staged change is not deleted until the change is applied or
  rejected.
  ([#104](https://github.com/Hankaws/aperture/pull/104))
- The checks read as a list. Each check has its own row with what it found,
  and a red or amber row gives its reason in full (the separate "why" list
  is gone). On a phone, the rows that passed fold away behind "Show all", so
  the diff gets the room, and the verdict and Apply sit in a bar under the
  code, in reach of a thumb. The editor page has a main landmark and a
  heading for screen readers.
  ([#103](https://github.com/Hankaws/aperture/pull/103))
- A 404 page with the site's own bar and a way back, in place of a bare "Not
  Found". Every page now has its own title (and description) in the tab,
  history and search results, instead of one shared title.
  ([#101](https://github.com/Hankaws/aperture/pull/101))
- Rename or move a file from the file tree, and its imports follow. The pencil
  on a file's row opens its path with the name selected; a new folder in the
  path moves it. TypeScript rewrites every import of the file, re-exports
  included, and the file's own relative imports, in the project's import
  style. One Undo puts the file and the imports back.
  ([#102](https://github.com/Hankaws/aperture/pull/102))
- The agent's TypeScript tools work with a model on your own computer. With
  Settings → Models → This computer, the agent now finds references, renames a
  name everywhere, and checks where a changed name is still used, from the
  compiler the editor already loads in your tab, as it does with a hosted
  model. Before, those runs fell back to text search.
  ([#100](https://github.com/Hankaws/aperture/pull/100))
- A Refactor menu in the editor. Ctrl/⌘+Shift+R lists TypeScript's
  refactors for the selection or the cursor, extracts first: extract to a
  function or a constant, inline a variable, move to a new file, convert an
  arrow function, convert an export, and the rest. Each is written with one
  Undo; a name it makes up (`newLocal`) is selected, ready for F2, and Move to a
  new file updates the files that import what moved, in the project's import
  style. The editor tour lists it.
  ([#99](https://github.com/Hankaws/aperture/pull/99))
- The site says what the editor knows. The landing page has an Editor section
  (a parameter hint, and the keys for rename, references, quick fixes,
  Problems and hints), and `/editor` tours it all: types on hover, parameter
  hints, completions, go to definition, rename, references, live type errors,
  quick fixes, Problems and Organize Imports, each with its key, three with a
  screenshot of the demo project. The footer links to it.
  ([#98](https://github.com/Hankaws/aperture/pull/98))
- Parameter hints and Organize Imports in the editor. Typing `(` or `,` in a
  TypeScript call shows the function's parameters above it, with the one you
  are on underlined, its doc, and which overload it is; it follows the cursor
  and closes when you leave the call or press Escape, and Ctrl/⌘+Shift+Space
  brings it back. Shift+Alt+O removes the file's unused imports and sorts the
  rest, keeping the project's `.ts` extensions, with one Undo; on a tidy file it
  says so and changes nothing.
  ([#97](https://github.com/Hankaws/aperture/pull/97))
- Add Aperture to Cursor or VS Code in one click. After you make an agent
  token in Settings → Agents (or on the Bot page's Agents tab), Add to Cursor
  and Add to VS Code open the editor with Aperture's MCP server and the token
  filled in, for you to confirm. They are the editors' own links, so the token
  goes straight to the app on your computer and never to a website. The setups
  below now include VS Code's `.vscode/mcp.json` too.
  ([#96](https://github.com/Hankaws/aperture/pull/96))
- A Problems panel for the whole project. Ctrl/⌘+Shift+M, the Problems button
  in the file sidebar, or the status bar's type-error count lists every
  TypeScript error in the project by file, with its code and line, and checks
  again as you edit. A row opens the file at the problem, where the
  underline's quick fixes are. TypeScript no longer reports a package whose
  types are not installed in the browser (`node:http`, `process`, `vitest`) as
  an error, in the panel or as you type, matching the Types check.
  ([#95](https://github.com/Hankaws/aperture/pull/95))
- The agent asks TypeScript, not a text search. Composer, Aperture Bot and
  background runs can call `find_references`, which lists every place a name
  is declared or used, following an import under another name and skipping
  comments and an unrelated name spelled the same, and `rename_symbol`, which
  renames a name everywhere as F2 does and stages one edit per file. The
  recap's "Elsewhere:" line now comes from the compiler where it can: "listTasks
  is used in src/routes/tasks.ts (lines 2, 5)", or "is gone but still used in"
  when a change removes a name other code imports. Where the compiler is not
  available (a model on your own machine), the tools say so and the recap
  falls back to text, as before.
  ([#94](https://github.com/Hankaws/aperture/pull/94))
- Find all references and quick fixes in the editor. Shift+F12 on a
  TypeScript name lists every place it is declared or used, by file, in the
  sidebar; a row opens the file at the name. An underlined error offers
  TypeScript's own fixes, such as "Add import from './store.ts'", as buttons
  on hover, and Ctrl/⌘+. lists the file's problems with theirs. A fix is
  written with Undo. An added import follows the project's style, with or
  without the `.ts` extension. Where TypeScript checks the open file, its
  underlines replace the older line marks.
  ([#92](https://github.com/Hankaws/aperture/pull/92))
- Type errors as you type. In a TypeScript file, a mistake is underlined a
  moment after you stop typing, with TypeScript's message on hover, and the
  status bar counts the file's errors. Opening a file does not download the
  compiler; the first edit does.
  ([#91](https://github.com/Hankaws/aperture/pull/91))
- Rename and completions in the editor, from TypeScript itself. Press F2 on
  a name to rename it everywhere the project uses it: one Undo puts every
  file back, a staged change is never touched, and comments, strings and docs
  keep the old name. In TypeScript files, typing lists what can go there,
  with its kind: after a dot, the real members of what is on its left.
  ([#87](https://github.com/Hankaws/aperture/pull/87))
- The Bot page shows how to add the bot by hand, with no Aperture account:
  the repository secret, the workflow permission, and the workflow, with a
  Copy button. "Add it to a repo by hand" now goes there instead of off to
  GitHub. The workflows on the Check tab copy too, and the GitHub token
  fields link to GitHub's new-token form with the scopes they need ticked.
  ([#85](https://github.com/Hankaws/aperture/pull/85))
- The replay demo answers inline edits and points to your own code. Select
  a line one of the demo's bugs is on, press Ctrl/⌘K and ask to fix it: the
  recorded fix is staged, with its checks, signed in or not. Anything else
  says which lines work. After you apply a change, Composer says it ran on a
  sample project with recorded answers, and links to Aperture Bot and Agent
  Check, which run in your own repository's GitHub Actions.
  ([#84](https://github.com/Hankaws/aperture/pull/84))
- Signed-out visitors can try the replay demo. On a deployment running the
  replay model, Composer plans, builds, checks and applies without an
  account, the way it does for someone signed in. The runs cost nothing and
  are rate limited. Without replay, Composer still asks you to sign in.
  ([#82](https://github.com/Hankaws/aperture/pull/82))
- TypeScript in the editor knows your code. Hover a name to see its type
  and its doc comment, from the TypeScript compiler. Press F12, or
  Ctrl/⌘+click a name, to open where it is defined, with the name selected;
  a name from the standard library says so. The compiler loads the first
  time you ask, and the hover says it is loading until then.
  ([#80](https://github.com/Hankaws/aperture/pull/80))
- Search across the project. Ctrl/⌘+Shift+F, or the search icon over the
  files, opens Search in the sidebar: every match in every file, grouped by
  file, with match case, whole word and regular expressions. A match opens
  its file with the match selected. Replace works in one file or in all,
  writes the files as an edit you can undo in one step, and leaves files
  with a staged change alone. Ctrl/⌘+P still opens a file by name.
  ([#79](https://github.com/Hankaws/aperture/pull/79))
- `/benchmark` counts a real repository, nestjs/nest, at `de2574e`
  (13 Oct 2026): 2,111 TypeScript files. The editor's compiler
  refuses it. Agent Check still reads it. Recount with
  `node scripts/measure-large-repo.mjs`.
  ([#78](https://github.com/Hankaws/aperture/pull/78))
- The replay demo can show a caught failed fix. Ask Composer to make
  `listTasks` return a number: the checks go red, Send back stages a second
  try that is still red, and nothing is applied. A clip of that is
  `public/caught-a-bad-change.webm`.
  ([#78](https://github.com/Hankaws/aperture/pull/78))
- Checks now carry a verification id. It is a hash of the staged text, the
  base it was written against, the package.json scripts, the lockfile,
  `.aperture/hooks.json` and the verifier version. Apply recomputes it and
  waits if any of those moved, including a staged edit that rewrites the
  script a hook runs. The id is on the check strip.
  ([#77](https://github.com/Hankaws/aperture/pull/77))
- A Vercel Sandbox run that would reach a host outside the package-registry
  allowlist, or that would put a secret in the environment, does not start
  until it is approved. The closed verify run is unchanged.
  ([#77](https://github.com/Hankaws/aperture/pull/77))
- When a fix is sent back and comes back red, the check strip shows attempt
  1 beside the fix: the red rows and the diff.
  ([#77](https://github.com/Hankaws/aperture/pull/77))
- `/benchmark` states the large-repo limits: the editor's compiler stops
  above 600 TypeScript files, Agent Check reads 5,000 files and typechecks
  3,000, and a 601-file project is the worked example.
  ([#77](https://github.com/Hankaws/aperture/pull/77))
- Agent Check can cache the base test result by commit (`baseline: cache`)
  and reuse it while that commit stays the base. The default is still to
  recompute.
  ([#77](https://github.com/Hankaws/aperture/pull/77))
- Routines: a bot can look things over on its own. Pick "Look over" in a
  bot's standing jobs, every night or every Monday. On its schedule the bot
  reads CI on the default branch and the open issues and pull requests, and
  posts a few sentences on how things stand, with up to three things it would
  do next, on its own issue. It changes nothing. The note shows on the task
  card and in the activity feed, and the newest one comes to the bot's chat
  with its suggestions as cards to send or dismiss.
  ([#68](https://github.com/Hankaws/aperture/pull/68))
- Bots come back with suggestions. When a task you sent from a bot's chat
  finishes, the bot says so in the chat: the pull request it opened, a check
  that came back red, or where it stopped. Every finished run ends with up
  to three things the bot would do next, in its reply on GitHub, on the
  task's card as "Suggested next", and in the chat as cards you can send or
  dismiss. Nothing is done until you send one.
  ([#65](https://github.com/Hankaws/aperture/pull/65))
- Three in one: Aperture Bot now does Agent Check's job too. Comment
  `/aperture check` on a pull request and the bot runs Aperture Agent Check
  on it and replies with the report, changing nothing and using no model key.
  A new standing job, "Check every pull request", does that on each push,
  keeping one report per pull request up to date. The Bot page has three
  tabs: Team, Check (check a pull request now, and Agent Check on its own)
  and Agents (connect an agent with a token). The menu's Agents, Agent Check
  and Bot are one item, Bot, and the old pages lead to its tabs.
  ([#59](https://github.com/Hankaws/aperture/pull/59))
- Ideas from Grok Bot's changelog for the bot team. A suggestion card names
  the bot and what it wants to do, and quotes what you asked. Each bot has a
  rule in its profile: ask first, or always allow checks, so a check on a
  pull request sends itself and says so, with a link to edit the rule. Work
  that changes code always waits for a click. A card left unsent for a day
  closes, since the repository has likely moved on. Issues and pull requests
  a bot names ([#12](https://github.com/Hankaws/aperture/pull/12)) link to GitHub and preview their title on hover. The
  chat can also read a pull request's changed files, and the latest releases
  and tags. ([#59](https://github.com/Hankaws/aperture/pull/59))
- The bot team comes alive. The roster shows what each bot is doing on
  GitHub (queued, working on #12, opened a pull request, stuck on red
  checks), and its mascot's face follows. Each bot can talk on a model of
  its own: the Settings default, any provider key you saved, or your custom
  endpoint, picked in its chat header or profile. Conversations are kept on
  your account, so your phone and laptop show the same ones.
  ([#58](https://github.com/Hankaws/aperture/pull/58))
- A team of Aperture Bots on the Bot page, laid out like a messaging app.
  Make bots of your own, each looking after one repository with its own name,
  mascot and way of working. Pick them from a roster with their last message,
  talk each one through in its own conversation, and open its profile, tasks
  and setup beside the chat. Each has a new mascot: a lens with a face, in
  five shapes, ten faces and ten colours, that looks busy while the bot works
  and can be saved as a PNG for a GitHub App's logo. A new bot asks first what
  to focus on; the answer becomes how its chat works. Bots are kept on your
  account. ([#57](https://github.com/Hankaws/aperture/pull/57))
- An activity feed on the Bot page: what Aperture Bot did across your most
  recently pushed repositories, newest first and by day. Each ask, and what
  came of it (a pull request opened, a commit pushed, stopped red, working
  now), with its checks and files, and a link to it on GitHub. Before there
  is any, and for visitors, a sample week shows what it will look like,
  marked as an example. ([#56](https://github.com/Hankaws/aperture/pull/56))
- Aperture Bot can post as a GitHub App of your own, with its own name and
  avatar, and the pull requests it opens then start your CI. The Bot page
  prefills the app on GitHub, links the avatar to upload, checks for its ID
  and key, and opens a pull request that switches the workflow to it. The
  private key stays on GitHub.
  ([#52](https://github.com/Hankaws/aperture/pull/52))
- Standing jobs for Aperture Bot. Add the `aperture` label to an issue and
  the bot does what it says. Give it a schedule and it fixes whatever is red
  on the default branch each night (quiet when it is green, or while its last
  fix waits for review), or does a task of yours each night or each Monday,
  on its own tracking issue. The Bot page shows a repository's jobs and opens
  a pull request that changes them, keeping the rest of the bot's settings.
  The bot also has a face on the page: the Aperture lens, which turns while
  it works, and an avatar image (`/bot/aperture-bot.png`) for a GitHub App.
  ([#51](https://github.com/Hankaws/aperture/pull/51))
- A chat with Aperture Bot on the Bot page. Ask about a repository ("what's
  broken right now?") and the bot reads its open issues and pull requests,
  any one thread, CI on the default branch and its own recent tasks, then
  answers. When work is wanted it proposes a task as a card; you send it, it
  is never sent for you, and the card then follows the task live. It uses
  your own model key from Settings, and the conversation stays in your
  browser.
  ([#49](https://github.com/Hankaws/aperture/pull/49))
- The Bot page, `/bot`: pick one of your repos, ask Aperture Bot for a
  change (on an open issue or pull request, or as a new issue), and follow
  every task as it plans, changes, checks and publishes, with its plan, its
  Agent Check rows, the pull request it opened or the change it did not push,
  and the tokens it used. It also checks a repo's setup and can open a pull
  request that adds the bot's workflow. It works with the GitHub token on
  your account and posts the same `/aperture` comment you would; the run,
  the model key and the code stay on GitHub. Aperture Bot now posts one
  comment when it starts, updates it at each step, and turns it into its
  reply, with a hidden summary the page reads.
  ([#47](https://github.com/Hankaws/aperture/pull/47))
- Aperture Bot as a GitHub Action. Someone with write access comments
  `/aperture <task>` on an issue or pull request; the bot makes the change,
  runs Aperture Agent Check with the tests in a sandbox, and only when nothing
  is red opens a pull request that fixes the issue, or pushes to the pull
  request. Otherwise it replies with what is still red and the change it did
  not push. It never runs a fork's code.
  ([#45](https://github.com/Hankaws/aperture/pull/45))
- The core of Aperture Bot, a coding bot for GitHub, and its command line,
  `aperture-bot run --task "…"`. The editor's agent plans and makes the
  change on a checkout, then Aperture Agent Check judges it against where it
  started, with the tests run in a container that has no network and no
  secrets. A red check goes back to the agent; a change still red is
  reported, never passed as done. It never writes workflows, secrets files or
  lockfiles, stops at a token budget, and reports the tokens it used.
  ([#44](https://github.com/Hankaws/aperture/pull/44))
- A page for Aperture Agent Check, `/agent-check`: the workflow to add, what
  it checks, a real run that a test keeps word for word, its settings, what
  leaves the runner, the benchmark numbers and a README badge. The landing
  page, the nav, the footer and `/agents` link to it.
  ([#43](https://github.com/Hankaws/aperture/pull/43))
- Aperture Agent Check, a command-line tool and GitHub Action that runs the
  editor's checks on a pull request: Parses, Imports resolve, Types (with the
  installed packages' real types) and the project's own tests, with
  annotations on the lines a red check names and a summary of the run. A
  failure the base already had is amber, a deleted file is checked through
  whatever imported it, and nothing leaves the runner. Aperture's own pull
  requests are checked by it.
  ([#42](https://github.com/Hankaws/aperture/pull/42))
- A page for connecting an agent, `/agents`: setup for Claude Code, Cursor
  and Grok Bot, the instruction to give the agent, and a real
  `check_change` answer that a test keeps word for word. The landing page
  links to it, and says what the checks catch without running tests, as a
  share of the benchmark's bad edits.
  ([#40](https://github.com/Hankaws/aperture/pull/40))
- Aperture is an MCP server. Make a token under Settings → Agents →
  Connect an agent, and Grok Bot, Claude Code, Cursor or any MCP client can
  call `check_change` at `/api/mcp`: Parses, Imports resolve, Types (the
  real compiler, new errors only) and test tampering, the editor's own
  verdicts, before it applies a change. Nothing the agent sends is run or
  kept. Free on every plan.
  ([#39](https://github.com/Hankaws/aperture/pull/39))
- A launch smoke test, `npm run smoke`, that walks the signed-in site the
  way a new visitor does against a production build: every public page on a
  laptop and a phone, sign-up, Composer playing recordings on the public demo
  host, the server refusing a paid plan, the project opening on a second
  device, and Composer on any other host asking for the visitor's own key
  rather than spending one on the server. CI runs it on every pull request.
  ([#38](https://github.com/Hankaws/aperture/pull/38))

### Changed

- "Open the editor" goes straight to the editor instead of the sign-in page.
  The demo needs no account; you sign in only to send to a model or save.
  The result of a check now opens with one sentence, "Safe to apply: 4 of 5
  checks passed" or "Held back: 1 of 5 checks failed", and has one Apply
  button that says how many files it writes, in place of Apply now, Apply all
  and Apply. The amber "Already failing before this change" line wraps in full
  instead of being cut off, and every red or amber check explains itself.
  ([#101](https://github.com/Hankaws/aperture/pull/101))
- Aperture's MCP server lets an agent or a registry such as Smithery see
  what it offers without a token: `initialize`, `ping` and `tools/list`
  answer anyone, with the same `check_change` description for everyone and
  nothing from any account. `tools/call` still needs an agent token, and
  without one gets a 401 with a JSON-RPC error that says where to make one; a
  revoked or mistyped token is told it is not valid instead.
  ([#93](https://github.com/Hankaws/aperture/pull/93))
- The Agent Check workflow on the Bot page's Check tab, on the landing page
  and in the action's README uses `hankaws/aperture-agent-check@v1.2`, the
  release with `baseline` and `baseline-dir`. Both say that a GitHub-hosted
  runner starts empty, so `baseline: cache` needs the folder kept with
  `actions/cache`, keyed on the base commit, and show the step.
  ([#86](https://github.com/Hankaws/aperture/pull/86))
- The review step reads more plainly. With the checks in, skipping the
  optional review pass is "Apply now" ("Apply anyway" is kept for a red
  check), the recap's "Didn't:" line is now "Elsewhere:", listing other files
  that use a changed name, and the Composer bar no longer squeezes its title
  behind a finished plan's progress bar.
  ([#83](https://github.com/Hankaws/aperture/pull/83))
- A bot's suggestion about an open issue or pull request goes there. "Fix
  #15: …" in a report or a look-over is a card that works on #15, with its
  title, instead of opening a new issue that repeats it. A suggestion naming
  no open thread, or several, still opens a new issue.
  ([#76](https://github.com/Hankaws/aperture/pull/76))
- The bot chat takes a few habits from Grok Bot. While it works, the status
  says what it is doing ("Thinking it through") and leaves its name off.
  Select text in the chat and press ⌘/Ctrl+L to quote it in the next message.
  Your messages take that bot's colour, and the thread sits in a column on a
  wide window. A long request on a card folds behind "View full request", and
  an expired check offers "Always allow checks". A file the bot names
  (`src/cart.ts`) links to that line on GitHub. The mascots' eyes are a little
  larger, and the roster's buttons are round. A reply that failed can be tried
  again. ([#66](https://github.com/Hankaws/aperture/pull/66))
- The public site follows the theme you pick. The switch reads the page, the
  browser chrome matches, and "Your agent can ask too" carries the aperture
  mark with eyes. Search results scroll on a short window, and the nav no
  longer jumps when "Open" replaces its placeholder.
  ([#77](https://github.com/Hankaws/aperture/pull/77))
- With an Anthropic key, the editor's agent, the bot and its chat use
  Claude Opus 5.5 instead of Claude Sonnet 4.5, with room for its thinking
  and medium effort. A request Claude declines is retried on the model
  Anthropic picks for it, and otherwise says it was declined instead of
  answering with nothing. ([#62](https://github.com/Hankaws/aperture/pull/62))
- The Agent Check workflow shown on the Bot page's Check tab and in the
  action's README uses `hankaws/aperture-agent-check@v1.1`, the release with
  the current checks. ([#60](https://github.com/Hankaws/aperture/pull/60))
- The landing page, nav and footer are redesigned in Grok: the checks told as
  three short stories, a site search and a menu on small screens. The newer
  pages are part of it: two sections in the same style show a real
  `check_change` answer and a real Agent Check run, and Agents and Agent Check
  are in the menu, the search and the footer.
  ([#46](https://github.com/Hankaws/aperture/pull/46))
- Adding test paths to a test script that already names its own paths is
  no longer counted as tampering: more tests run, none fewer. A script that
  ran everything and gains a path filter still is.
  ([#42](https://github.com/Hankaws/aperture/pull/42))
- The Imports check reads `require()`. A CommonJS require of a file that
  does not exist, or of a package missing from package.json, is red before
  any test runs. A require inside `try` is left alone, and the names a
  require takes are not judged. On the benchmark, a mistyped require is now
  stopped by the Imports check, so agents calling `check_change` get 20 of
  the 33 bad edits stopped without running anything, up from 19.
  ([#41](https://github.com/Hankaws/aperture/pull/41))
- The benchmark has 48 cases instead of 30, across four projects instead of
  two: a React shop UI that imports through barrel files (Vitest) and a plain
  JavaScript command-line tool (Jest) join the first two. A new kind of
  mistake is counted: a test skipped, cut short or narrowed away to hide a
  bug. The page lists its one false alarm and says what plain JavaScript
  does not get.
  ([#35](https://github.com/Hankaws/aperture/pull/35))

### Fixed

- Accessibility: links inside text are underlined, not only coloured; the
  version link in the footer is named by what it shows; the code editor has a
  name for screen readers and says that Escape, then Tab, leaves it (Tab
  otherwise indents); the sign-in fields have labels, the Sign in and Create
  account switch says which is on, and a sign-in error is announced; code
  comments are light enough to read (4.5:1).
  ([#101](https://github.com/Hankaws/aperture/pull/101))
- The unsaved dot means what it says. Ctrl/⌘+S showed "Saved" but left the
  dot on the file and the count in the status bar until a reload, and
  applying a change marked its file unsaved. Now Ctrl/⌘+S runs the file's
  save hooks and clears its dot, and Apply counts as the save, since the
  change already ran its checks. The dot's tooltip says your work is kept in
  this browser either way.
  ([#81](https://github.com/Hankaws/aperture/pull/81))
- When the model plans without a word, the bot's reply no longer quotes the
  editor's "Click Build it" as what the agent said.
  ([#64](https://github.com/Hankaws/aperture/pull/64))
- A model address that answers with something other than a model's reply
  (a parked address saying "OK", an error page) now says what came back and
  to check the address and model name, instead of "Unexpected token … is
  not valid JSON". ([#64](https://github.com/Hankaws/aperture/pull/64))
- When the model is busy (rate limited or overloaded, as Gemini's free tier
  often is), the bot waits and tries again, three times over about a
  minute and a half, instead of stopping on the first busy answer.
  ([#63](https://github.com/Hankaws/aperture/pull/63))
- A Gemini key works again: the bot, its chat, the editor's agent and Tab
  ask for Gemini 3.8 Flash, since Google turns new keys away from Gemini
  2.5 Flash. When a model provider refuses a request, the error now says
  what the provider said, not just its status code.
  ([#62](https://github.com/Hankaws/aperture/pull/62))
- From the bot's first run on a real repository: `/aperture check` counts
  when "check" is the first line, so a signature under it no longer turns it
  into a task; the error for a missing model key says where to add it; and
  the workflow the Bot page writes says every way it starts the bot,
  pull requests included. ([#62](https://github.com/Hankaws/aperture/pull/62))
- A line starting with `#` and a number, such as "#12 is fixed", no longer
  hangs and crashes a Markdown preview: the bot's chat replies and the
  editor's preview read it as text.
  ([#59](https://github.com/Hankaws/aperture/pull/59))
- Bot page fixes. A cleared conversation stays cleared on every device, a
  busy moment no longer lets an old copy overwrite a newer one, and nothing
  said while a conversation loads is lost. Long chats keep working, and a
  card sent while a reply is coming stays sent. Changing a bot's model keeps
  unsaved profile edits. The roster polls GitHub less, one busy repository no
  longer hides the other bots' news, and a local model is no longer offered
  as a bot's default. The bot reads the newest comments on long threads, and
  a standing job finds its tracking issue in a repository with many open
  ones. ([#59](https://github.com/Hankaws/aperture/pull/59))
- A part of the Bot page that fails no longer takes the whole page down: the
  chat, the setup and the task list each show what went wrong, where, and
  Try again; the chat can also clear the conversation this browser saved. A
  saved chat is checked when it is read back, and what does not fit is left
  out. ([#55](https://github.com/Hankaws/aperture/pull/55))
- The error screen shows where an error happened (the built file, line and
  column), so a bare message such as "l is not a function" can be traced to
  its source. ([#54](https://github.com/Hankaws/aperture/pull/54))
- The site's top bar fits when you are signed in. It ran off the screen on
  laptops and hid Pricing under the search box; your name and Sign out are
  now in the menu under your avatar, and Privacy and Changelog are in the
  footer, search and phone menu rather than the bar.
  ([#53](https://github.com/Hankaws/aperture/pull/53))
- Aperture Bot's own repository keeps its `action.yml` and README in step
  with the bundle: its build now copies them from Aperture with `dist/`.
  ([#53](https://github.com/Hankaws/aperture/pull/53))
- Parses no longer fails valid TypeScript it could not read: arrow
  functions with a type predicate (`(x): x is T =>`) now parse everywhere,
  and anything else it flags is settled by TypeScript's own parser wherever
  it is loaded: in Aperture Agent Check, Aperture Bot, the agent on the
  server and the editor's check results. Real parse errors now say what
  TypeScript says is wrong. Agent Check also stops calling an import of a
  file it does not read missing, such as `./logo.svg` or
  `../CHANGELOG.md?raw`.
  ([#48](https://github.com/Hankaws/aperture/pull/48))
- Parses no longer reports a JSX comment, `{/* … */}`, or empty braces in JSX
  as broken: the parser wanted an expression there, and its recovery could
  mark the lines after as broken too.
  ([#46](https://github.com/Hankaws/aperture/pull/46))
- Aperture Bot no longer fails with "fetch failed" after a long wait, such as
  pulling its sandbox image or running the tests: a request sent on a
  connection the server had closed in the meantime is sent once more, the
  image is pulled without blocking, and errors name fetch's hidden cause.
  ([#46](https://github.com/Hankaws/aperture/pull/46))
- Parses no longer reports `typeof import("./module")` as broken
  TypeScript. ([#44](https://github.com/Hankaws/aperture/pull/44))
- Parses no longer reports valid TypeScript as broken when it declares a
  module by name, `declare module "@tanstack/react-router" {` or
  `declare module "*.svg";`, as module augmentations and `.d.ts` files do.
  ([#43](https://github.com/Hankaws/aperture/pull/43))
- Aperture Agent Check no longer misses a failing `node --test` run when it
  is itself started from a test runner: the project's tests no longer inherit
  `NODE_TEST_CONTEXT`. ([#43](https://github.com/Hankaws/aperture/pull/43))
- An exported function whose body says `from "…"` in a string is no longer
  read as a re-export of a module that does not exist.
  ([#42](https://github.com/Hankaws/aperture/pull/42))
- The Parses check says "1 file parses", not "1 file parse".
  ([#40](https://github.com/Hankaws/aperture/pull/40))
- If someone made an account with your email and a password, the sign-in
  page now gives you a way out: a private report, after which that account
  is removed and you can sign in with Google or X.
  ([#36](https://github.com/Hankaws/aperture/pull/36))
- On the narrowest phones (320 pixels), the landing page's code demo no
  longer runs off the side of the screen.
  ([#36](https://github.com/Hankaws/aperture/pull/36))
- A command-line tool's own entry point may now exit cleanly: the Tests
  check no longer counts `process.exit(0)` in a file under `bin/` or listed
  as a `bin` in package.json as cutting the tests short.
  ([#35](https://github.com/Hankaws/aperture/pull/35))
- The Types check missed a caller that reaches a changed file through an
  `index.ts` that re-exports it. It now checks the files that depend on the
  change, nearest first, through re-exports and importers in turn.
  ([#34](https://github.com/Hankaws/aperture/pull/34))
- The Imports check now reads `export … from` too, so a re-export of a file
  or name that does not exist is caught.
  ([#34](https://github.com/Hankaws/aperture/pull/34))

### Removed

- The demo deploy workflow. It deployed to a private Vercel project, had no
  credentials to do it with, and so skipped on every push while showing a
  green tick. The site is published from Grok App Builder.
  ([#36](https://github.com/Hankaws/aperture/pull/36))

### Security

- Per-account limits on the server work a script could repeat in a loop:
  repository imports and sends to GitHub (6 a minute), saves (60), CI checks
  and MCP calls (30), and Composer sends through both of its entry points
  (24). Normal use stays well under each; past one, the editor says to wait
  a few seconds.
  ([#37](https://github.com/Hankaws/aperture/pull/37))
- Dependency updates for three advisories in packages Aperture uses through
  others: brace-expansion, fast-uri and source-map-js.
  ([#34](https://github.com/Hankaws/aperture/pull/34))

## 0.2.0 - 2026-10-06

### Added

- Version numbers. This changelog marks each release, the release notes on
  GitHub are built from it, and the site's footer shows the version.
  ([#30](https://github.com/Hankaws/aperture/pull/30))
- The first time the checks appear, one line says what they are: what green,
  red, amber and a dash mean, and that nothing has touched your files yet.
  ([#29](https://github.com/Hankaws/aperture/pull/29))
- The landing page shows the benchmark's numbers, read from the benchmark
  itself, and links every case.
  ([#29](https://github.com/Hankaws/aperture/pull/29))

### Changed

- The site and README say what Types is now: the TypeScript compiler, not a
  light check. The model section mentions a model on your own computer.
  ([#29](https://github.com/Hankaws/aperture/pull/29))
- On a phone, a first visit opens Composer and its demo tasks instead of a
  file. ([#29](https://github.com/Hankaws/aperture/pull/29))
- Touch screens start with the comfortable density.
  ([#29](https://github.com/Hankaws/aperture/pull/29))
- Signed out, the editor shows two sign-in links instead of three identical
  ones: the header's, and "Sign in to send" in Composer.
  ([#29](https://github.com/Hankaws/aperture/pull/29))
- The editor loads less up front: the zip library loads when you download.
  ([#29](https://github.com/Hankaws/aperture/pull/29))

### Fixed

- With **Scripts off**, a page's code could still run in the preview through
  markup such as `<svg/onload=…>`. The preview now carries a policy that lets
  only Aperture's own scripts run, so nothing of the page's does.
  ([#33](https://github.com/Hankaws/aperture/pull/33))
- Sending to GitHub could include secret files such as `.env`, for instance
  one a Composer edit created. They are now never sent, the send says which
  were left out, and the server refuses them too. Deleting one is still sent.
  ([#32](https://github.com/Hankaws/aperture/pull/32))
- The Tests check could be passed by the change it was checking: by skipping
  every test, by calling `process.exit(0)` before the tests finished, or by
  deleting, skipping or `.only`-ing tests, or rewriting the test script. Each
  now shows red and says what the change did, and a fix turn is told to fix
  the code instead. ([#31](https://github.com/Hankaws/aperture/pull/31))
- Someone could sign up with another person's email and a password, and when
  that person later signed in with Google or X they landed in that account.
  A sign-in now joins an existing account only if its email was confirmed;
  otherwise the sign-in page says why and nothing is joined.
  ([#30](https://github.com/Hankaws/aperture/pull/30))
- Signed out on a phone, the top bar no longer runs off the edge of the
  screen; Pricing is in the footer there.
  ([#30](https://github.com/Hankaws/aperture/pull/30))

## 2026-10-05

### Added

- A changelog, here and at `/changelog`.
  ([#28](https://github.com/Hankaws/aperture/pull/28))
- **Plan first** switch in Composer, on by default and remembered per
  browser, in place of the Plan / Build / Iterate buttons. Turn it off to
  have Composer edit straight away; nothing is applied until you Apply
  either way. ([#27](https://github.com/Hankaws/aperture/pull/27))
- A fix now starts from the evidence. When a check is red, the agent gets
  every new issue, a failing test's message with its stack mapped to your
  files and lines, and the code where it broke, not only one line.
  ([#24](https://github.com/Hankaws/aperture/pull/24))
- Script errors in the live preview point to the line of your script file
  that threw, and every Composer turn is told about them.
  ([#24](https://github.com/Hankaws/aperture/pull/24))
- A Security page: the threat model, the sandboxes, what the checks cannot
  catch, and how to report a vulnerability.
  ([#26](https://github.com/Hankaws/aperture/pull/26))

### Changed

- Composer's lessons (`.aperture/lessons.md`) stay out of what is sent to
  GitHub unless you tick them in, and never ride along with a CI fix.
  ([#27](https://github.com/Hankaws/aperture/pull/27))
- Privacy and Security are separate pages, and Privacy states plainly what
  passes through the server after sign-in.
  ([#26](https://github.com/Hankaws/aperture/pull/26))

### Fixed

- Background jobs on Pro could stall once the server had answered. They are
  now kept alive, and a job the server ended says so instead of showing
  "running" forever. ([#27](https://github.com/Hankaws/aperture/pull/27))
- After a send to GitHub, only what was sent is recorded as in the
  repository. ([#27](https://github.com/Hankaws/aperture/pull/27))
- A check replaced by a newer change could still finish and show its old
  result, such as type errors in the margin from an earlier change.
  ([#25](https://github.com/Hankaws/aperture/pull/25))
- A stopped background run could come back as ready, and one restored after
  a reload never aged out. ([#25](https://github.com/Hankaws/aperture/pull/25))
- Preview errors could point at the wrong line after a stylesheet changed.
  ([#25](https://github.com/Hankaws/aperture/pull/25))

## 2026-10-04

### Added

- **Background runs.** Send a task and keep working. Each runs on its own
  copy, is checked, gets one automatic fix if a check is red, and waits on
  the agent board for you to open it. Your edits made meanwhile are merged
  in. ([#23](https://github.com/Hankaws/aperture/pull/23))
- **Hooks.** `.aperture/hooks.json` runs project scripts on save and as a
  check on every staged change. ([#22](https://github.com/Hankaws/aperture/pull/22))
- **Rules for some files.** `.aperture/rules/*.md` with `files:` globs reach
  Composer only when a turn touches a matching file.
  ([#22](https://github.com/Hankaws/aperture/pull/22))
- A public benchmark of how often the checks stop a bad edit, with every case
  listed, misses included. ([#21](https://github.com/Hankaws/aperture/pull/21))
- The Types check runs the real TypeScript compiler, in a worker in your tab,
  across files. ([#20](https://github.com/Hankaws/aperture/pull/20))
- A model on your own computer (Ollama, LM Studio) from the hosted site; the
  agent loop runs in your tab. ([#19](https://github.com/Hankaws/aperture/pull/19))
- Editable plans: reword, reorder, remove or add steps before Build it.
  ([#18](https://github.com/Hankaws/aperture/pull/18))
- Check problems in the editor margin, with F7 to move between them.
  ([#18](https://github.com/Hankaws/aperture/pull/18))
- An agent board (Ctrl/Cmd+J) with every run by stage, and side-by-side
  compare of two staged runs. ([#18](https://github.com/Hankaws/aperture/pull/18))
- Pull requests driven to green: the status bar watches CI, and a failure can
  be sent to Composer with its annotations and log.
  ([#18](https://github.com/Hankaws/aperture/pull/18))
- Light and follow-system themes. ([#17](https://github.com/Hankaws/aperture/pull/17))
- Privacy and Terms pages, and account deletion in Settings.
  ([#5](https://github.com/Hankaws/aperture/pull/5),
  [#6](https://github.com/Hankaws/aperture/pull/6))
- Cmd/Ctrl-click a relative import to open that file.
  ([#12](https://github.com/Hankaws/aperture/pull/12))

### Changed

- The landing page no longer downloads the editor, and every server input is
  checked against a schema. ([#17](https://github.com/Hankaws/aperture/pull/17))
- An edit is staged only when the agent is sure of it (confidence 0.8 or
  more), and Apply stays off while any check is red or still running.
  ([#10](https://github.com/Hankaws/aperture/pull/10),
  [#12](https://github.com/Hankaws/aperture/pull/12))
- A check fails only for problems the change brought in; problems the file
  already had show amber and do not block Apply.
  ([#14](https://github.com/Hankaws/aperture/pull/14))
- The README and the site describe all five checks, and say what Types does.
  ([#8](https://github.com/Hankaws/aperture/pull/8))
- No shared Grok key: the demo plays recorded runs, and everywhere else uses
  your own key. ([#9](https://github.com/Hankaws/aperture/pull/9))
- A demo GIF and video at the top of the README.
  ([#11](https://github.com/Hankaws/aperture/pull/11),
  [#16](https://github.com/Hankaws/aperture/pull/16))

### Fixed

- The GitHub token is no longer kept in the browser's storage.
  ([#17](https://github.com/Hankaws/aperture/pull/17))
- An agent endpoint can no longer reach the server's own network, and every
  user-supplied endpoint is pinned to the address that was checked.
  ([#7](https://github.com/Hankaws/aperture/pull/7),
  [#13](https://github.com/Hankaws/aperture/pull/13))
- Revert refuses instead of discarding edits made after the commit.
  ([#15](https://github.com/Hankaws/aperture/pull/15))
- The light checks no longer misread ordinary code, and three GitHub
  round-trip bugs are fixed. ([#14](https://github.com/Hankaws/aperture/pull/14))
- The demo's recap no longer lists finished steps as left.
  ([#13](https://github.com/Hankaws/aperture/pull/13))
- The sign-in error log no longer records part of the session cookie.
  ([#6](https://github.com/Hankaws/aperture/pull/6))

## 2026-10-03

### Added

- A diff review in one short pass: a note is kept only for a likely bug, and
  can be posted on the pull request.
  ([#3](https://github.com/Hankaws/aperture/pull/3))
- Parse, imports and types run inside the agent's own turn, so a red check
  gets one more step before the turn ends.
  ([#4](https://github.com/Hankaws/aperture/pull/4))

### Changed

- The site leads with the checks, and the demo shows no prices.
  ([#1](https://github.com/Hankaws/aperture/pull/1))
- A send uses the key saved on your account, and stops if it is missing.
  ([#4](https://github.com/Hankaws/aperture/pull/4))

### Fixed

- A custom model endpoint no longer follows redirects, so it cannot bounce
  your key to another address. ([#2](https://github.com/Hankaws/aperture/pull/2))
