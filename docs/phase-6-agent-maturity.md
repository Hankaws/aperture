# Phase 6 — Agent maturity

Phase 6 makes the agent more reliable and easier to measure. The owner accepted the order below on 23 December 2026, and it was merged into `main` a day later. The release checks in [phase-5-integration.md](phase-5-integration.md) come before it goes live.

| Slice | What | State |
| --- | --- | --- |
| 6.1 | Measure whether the agent finishes a task | In `main` |
| 6.2 | Jobs that survive a server restart | In `main` |
| 6.3 | Provider failures | In `main` |
| 6.4 | Finding the right code and notes | In `main` |
| 6.5 | Show what a run used and cost | In `main` |
| 6.6 | Outside agents and other computers | In `main` |
| 6.7 | Claude keeps its train of thought | In `main` |

## Phase 6.1 — Measure the agent

The check benchmark says whether a bad edit is caught. Nothing said whether the agent gets a job done.

- **Twelve small jobs, graded without asking the agent.** `npm run bench:agent` gives each one to the real agent loop, a plan turn and then a build turn. The result is graded with tests the agent never sees, the project's own tests, and the Parses, Imports and Types checks. It prints completion, model calls, retries, tokens and time for each job.
- **Every job is checked first.** A known correct answer has to pass and a believable wrong one has to fail, or the unit tests do.
- **Free in CI.** A scripted model plays the part of a real one. Seven of the scripts go wrong first and carry on only if the loop tells them what they need. With the loop's "your tests fail" message removed, two of the twelve jobs stop finishing and the command fails.
- **Code search is held to its score.** `npm run bench:search` asks the 35 existing questions of one fixed commit, so new files cannot move the result. When this was added, the agent was shown the right file for 9 of 18 development questions and 8 of 17 held-out ones. 6.4 has today's numbers.

**Know before you use it:**

- The scripted score, 12 of 12, says that the loop works. It says nothing about how good a real model is.
- A real model runs only by hand, with a key and a limit in dollars, and never in CI. None has been run: that needs the amount from the owner. The limit stops the next call, so the last one can go past it, and a call that does not say what it used ends the run.
- The scripted steps would cost between 5 cents (DeepSeek) and 32 cents (OpenAI) at list prices. A real model takes more of them.
- Tokens in a scripted run are an estimate, four characters each. Time is printed and not compared.
- Code a real model writes runs in a separate process that has no environment and can read no files but the test runner. Node 22 cannot also close the network to it.

**Fixed on the way:** a model often sends several edits at once. When one of them matched nothing in the file, the turn ended with the others, and neither the model nor the person was told. Now the model hears which edit was refused and can put it right. That takes one more call.

**Found on the way:** when a project already has failing tests, the loop tells the agent that its own edits do not pass and spends one more model call on it. It costs that extra call in three of the four `harbor-api` jobs. The editor's own check tells old failures from new ones; the server's did not. **Fixed since, for the test runners of Node, Vitest and Jest:** after a failure the server runs the same script once without the edits. What failed in exactly the same way before does not go back to the agent, unless the task is about it. Other tools, and any output that does not prove it, stay red as before. The benchmark's own runner prints only the names of failed tests, which proves nothing, so those three jobs still take the extra call.

## Phase 6.2 — Jobs that survive a server restart

A server job used to die with its server: it showed as running for 15 minutes, then failed, and Retry paid for everything again. Now another server finishes it.

- **Every finished step is saved.** A model reply, a script run, a page or a tool read is stored before the agent acts on it, sealed like the rest of the job (`user_job_steps`, migration 0051). A server that takes over plays the saved steps back, which costs nothing, and goes on with the first one that is missing.
- **A lost server is noticed in about a minute.** A running job is marked every ten seconds. After 60 silent seconds the open editor or the schedule timer queues it again. It is claimed like any other job, so the project's mode, permissions, schedule, budget and parallel limit are checked again.
- **The old server cannot write any more.** Saving a step or a result needs the claim, and a take-over ends the claim. A server that cannot save a step stops.
- **Counted once.** A job is one run on the account and one turn price in the project budget, however many servers it takes. Its running time adds up against the project's time limit. The call that was cut off is asked again, so that one can be billed twice, and the budget sets its share aside twice.
- **Retry goes on where a failed job ended**, and the board says after how many steps. If that fails again without one new step, the next Retry starts over. A stopped job always starts over.

**Never continued by itself:** a job run by an outside agent, because Aperture cannot see what it already did (the job fails and says to check there first); a job already continued twice; and one last heard from more than a day ago. Aperture's own agent sends no tool writes and runs no script that needs outside hosts while nobody is there, so no saved or repeated step changes anything outside.

**Know before you use it:**

- A server works on a job for four minutes at most, as on any turn. Then the job ends by itself, keeps the change it has made and says so. It is not handed on: another server takes over only from one that is lost.
- With no editor open, only the schedule timer finds a lost job. Without a timer it waits for the next visit.
- Project memory is read again on a take-over, so a deleted note stays deleted. If it changed in between, the result carries no memory receipt.
- Steps hold the project's code. They go when the job is done, stopped or deleted, and a failed job keeps them as long as the job itself, 30 days at most. The copy of the project a job was given goes when it is done; a failed or stopped job keeps it for Retry.
- During an upgrade, jobs claimed by the previous version keep the 15-minute rule.

**Evidence:** `scripts/test-job-recovery-postgres.mjs` kills one of two built servers in the middle of a paid job. The other finishes it, the model stand-in sees three calls (one finished, one cut off, that one again), and the account shows one run. `journal.test.ts` cuts three benchmark jobs at every possible step and gets the same edits each time. `test-jobs-postgres.mjs` races six workers for a lost job.

## Phase 6.3 — Provider failures

Only a busy provider was asked again, and only in a saved project. A reply that broke off halfway was taken for a whole one. Now one rule decides what may follow a failure: **a request the provider may charge for is never sent again**, neither to the same model nor to another.

| What happened | Same model again | Project's second model | Counts as spent |
| --- | --- | --- | --- |
| Too many requests, or overloaded (429, 503, 529) | Twice, after a wait | Then | No |
| A fault of the provider's own (500, 502 and others) | Twice, after a wait | Then | No |
| No connection, so nothing was sent | Twice, after a wait | Then | No |
| A certificate that cannot be trusted, so nothing was sent | No | Yes | No |
| Out of credit, or at a spending limit (402, or in its words) | No | Yes | No |
| Wrong key, or a key that may not do this (401, 403) | No | No | No |
| A request the provider does not take (400, 404 and others) | No (but see 6.7) | No | No |
| The provider gave up while working on it (408, 504, 524) | No | No | Yes |
| The reply broke off, or never came | No | No | Yes |
| The model declined to answer | No | No | Yes |
| The project's own daily limit | No | No | No |
| Anything else, such as Stop | No | No | Yes |

- **The same rule for every run**: saved projects, projects that are not saved, and a model on your own computer. A wait never goes past the end of the turn, and follows what the provider asks for.
- **Half a reply is not a reply.** A stream has to say that it is over, or give a reason to stop. One that only stops, or that sends an error partway, fails the step and says that it may still be charged. A tool call whose arguments were cut does not run. When a reply hits its length limit, the answer says so.
- **A project can have a second model.** It is off, and only its owner turns it on, per project, under Settings → Agents. Once the first model's own retries are used up it takes over the rest of the run, with the conversation so far. The reply names it, says why, and says that the code went there too. Turning it off counts from the next step.
- **Both count.** Each model has its own price and is counted once, also in a job that another server finishes. The session cap and the project's budget are checked before the second one is asked.
- **A restored database does not turn it on.** Like the project's other permissions, it waits until the owner confirms it.

**Know before you use it:**

- The second model gets what the first one would have got: the same instruction, files and chat. It is never asked when the first provider turned down the request itself, and never replaces a model on your computer.
- 500 and 502 used to stop a run and are now retried. OpenAI, Google and DeepSeek say to wait and try again. Google says that a failed request is not charged; the others do not say.
- A provider that charges for a request it refused would be undercounted. None of the guides of OpenAI, Anthropic, Google, xAI, DeepSeek and OpenRouter says that it does.
- A wrong key stops the run instead of moving to the second model, which would hide it.
- The outside agents, Aperture Bot, Tab and the MCP server keep their own rules.

**Evidence:** `second-model.test.ts` takes each kind of failure through retry, second model and stop, with and without a second model picked. `provider-failure.test.ts`, `openai-stream.test.ts` and `complete-providers.test.ts` do it with each provider's own error bodies and real broken connections on loopback. `scripts/test-spending-postgres.mjs` uses the built app, signed in, with two stand-in providers: the second one receives nothing until it is picked, and nothing after it is taken away, although its key is on the account. `scripts/test-job-recovery-postgres.mjs` kills a server while the second model works on a job; the next server finishes it and each model is counted once.

## Phase 6.4 — Finding the right code and notes

The agent's search read only the first 220,000 characters of a project and often answered with several pieces of one file. The list of files it starts with went by the alphabet and stopped after 5,000 characters, so in a large project it never reached the file a task was about. Project notes were matched by exact words, and a project could not enable more of them than fit into one run.

| On questions that were not used for tuning | Before | Now |
| --- | --- | --- |
| The code search shows the file that answers the question | 8 of 17 | 10 of 17 |
| A run gets the project notes its task needs | 21 of 57 | 30 of 57 |

- **The search ranks whole files, over the whole project.** All words of a file count, and its best function or section and its names count again. A rare word says more than a common one. The answer is one place per file: eight files with their code and up to eight more by name. What the agent has changed in the same run is found too.
- **Files are cut at their real functions and classes**, by keyword and indentation. That is fast enough for the editor's autocomplete, which uses the same names, and a test compares it with the editor's own parser on this project's source. Languages that write no spaces, such as Thai and Japanese, are split into words.
- **The project map starts with the files closest to the task** when a project does not fit, and says how many it names. Asked for 136 past changes to this project, it names a file that was then changed for 116. By the alphabet it was none.
- **A project may keep 100 notes instead of 24**, and more of them may be enabled than one run takes. While they all fit, all of them go, as before. When they do not, each run gets those closest to its task: by the words they share, how rare those are, and the files they name. The plan and the two messages before count too, because "Build it." says nothing by itself. Server runs, jobs, crews, models on your computer and the preview in Composer all choose the same way.
- **Both are held to their scores in CI.** `npm run bench:memory` asks for the notes that 97 tasks in eight made-up projects need; four projects were for tuning and four were held out. Both benchmarks can also ask what past changes to this project say they did (`--history`), because 18 questions are too few to tell a better ranking from luck.

**Know before you use it:**

- Both match words, not meaning. A note that shares no word with the task and names none of its files can be missed once there are more notes than fit. The agent is told to add the words the code may use.
- One author wrote the questions, the notes and the ranking. The held-out questions were asked once, after the work was finished, and nothing was changed because of the answer. The two sets are small, so read the numbers as a direction.
- Do not go back past 0.55.1. 0.55.0 cannot read a project with more than 24 notes, or with more than 4,000 characters of them enabled: the agent answers every message there with an error. Nothing is lost, and 0.55.1 and this version read them again.

**Evidence:** `search.test.ts`, `chunk.test.ts`, `repo-map.test.ts`, `memory-retrieval.test.ts` and `subject.test.ts` cover the rules, and `memory-usage.test.ts` a full memory in a real database. `scripts/test-project-notes-postgres.mjs` uses the built app, signed in, with 60 notes of which 37 fit: the preview shows the note the task needs, and the model gets it with the plan and again with "Build it.". Indexing this repository takes about an eighth of a second, a quarter of what it took, and a few milliseconds after an edit.

## Phase 6.5 — What a run used and cost

Before a run Aperture shows a fixed price, such as "~$0.08". Nothing said afterwards what the run had really used. Now one line does, under the reply in Composer and on a job: `grok-4.5 · 12.4K tokens · about $0.03 · 1 retry · 42s`. Opened, it gives the figures of each model and what to know about them. Runs on the agent board, background runs in the browser and Best of 3 have it too.

| Model | Tokens | Cost |
| --- | --- | --- |
| xAI | Reported at the end of each reply | Its own price, sent with the reply |
| OpenAI, Google, DeepSeek | Reported at the end of each reply | Its list price |
| Anthropic | Reported from the start of each reply | Its list price |
| OpenRouter | Reported at the end of each reply | Its own price, sent with the reply |
| Another endpoint of yours | If it reports them | Not known |
| A model on your computer | If it reports them | Free |
| An outside agent | Not reported | If the agent says it, in dollars |

- **The numbers are the provider's own.** They are read from every reply, streamed ones too, which used to be measured by their length. What a model thought counts, and so does what came from the provider's cache, at its lower price.
- **What is missing is said to be missing.** A reply that broke off or was stopped may have used more than was reported, so the line says "at least", or "not reported" when there is no number at all. A cost that nobody states is "not known". Nothing is guessed.
- **Every call counts**: a retry, the project's second model, each worker of a crew, the automatic fix, and a request that Claude declined and another Claude model answered. A call that the provider refused before it began counts as nothing used.
- **They stay with the run.** In Composer they are saved with the reply. On a job they are saved before each call leaves and after it ends (`user_jobs.figures`, migration 0055), so a server that takes over counts on, and so does Retry.
- **A project's daily token limit uses the same numbers.** Before a step it still sets aside an estimate, and afterwards it counts what the provider reported. An estimate stays only where nothing was reported.

**Know before you use it:**

- The cost is an estimate, and the provider's bill is what counts. List prices are in `src/lib/agent/prices.ts`, read on 23 December 2026, and somebody has to change them there when a provider does. Discounts and taxes are not in them.
- The session cap and a project's daily cost limit still count the fixed price of each run, because a limit has to be checked before the money is spent.
- Only Anthropic says what a reply has used before it ends. When you stop a run on another provider, its last call is not reported.
- The figures of a job are model names and numbers. Unlike its text they are not encrypted, and they go with the job after 30 days at most.
- Tab, the Chat page and the bots do not show figures.

**Evidence:** `complete-providers.test.ts`, `openai-stream.test.ts` and `usage.test.ts` read replies in each provider's documented format, whole, broken off and declined. No real provider was asked. `figures.test.ts`, `figures-text.test.ts` and `src/lib/jobs/figures.test.ts` cover the sums, the words and a job that changes servers. `scripts/session-cap.test.mjs` runs jobs that finish, fail halfway, are refused and are stopped. `scripts/test-spending-postgres.mjs` uses the built app, signed in: after a reload, finished, failed and stopped runs show their figures in Composer and on the agent board, also when two models shared a run.

## Phase 6.6 — Outside agents and other computers

### What an outside agent is told

An outside agent got your message, the chat before it and the project's files. It did not get the code you had selected, so "fix this" meant nothing to it, and it never heard of the rules you gave for every project. Both go along now.

- **The code you selected**: the file, the lines and what they say, as they are when you send. If a change to that file waits for Apply, the agent has the file with that change, so it is told that the lines are the ones from before it.
- **Your rules for every project.** A message that starts with Always, Never or Do not adds one, such as "Always write tests". They come right after the task.
- **You read it before you send.** The line under the box names all of it: "This chat, the project's files, the code you selected (lines 3 to 5) and your 2 rules for every project go to Bridge".
- **You can see the rules and take them out.** They were kept in the browser and sent with every task, and no screen showed them. Composer now lists them under the box, whichever agent does the work.
- **Keys stay hidden** in both, as they are in the files. If you select a hidden value, or a part of one, the agent reads `[redacted]` there. If you select more than 12,000 characters, it is told which lines you mean and not what they say.

### Windows and macOS

`npm run demo` shows the demo on Linux, macOS and Windows. Before, the README's own command failed on Windows, and so did `npm run dev`, `npm run build` and `npm test`.

- **Agent Check finds a monorepo's packages** there. One folder can have two names on both systems, so it could say that nothing was installed and leave the tests out.
- **A code search stays quick.** A pattern's first run on one long line could take 3.6 seconds on Windows and 0.14 seconds on Linux. It takes less than 0.1 seconds on both now.
- **CI runs setup, all unit tests, Agent Check, the production build and the demo on both**, for every pull request. "Linux, macOS and Windows" in `AGENTS.project.md` lists what had broken, and what to write instead.

**Know before you use it:**

- No real Claude Code or Gemini CLI was asked, only a stand-in that speaks the same protocol.
- Project notes, and the changes you skipped, still do not go to an outside agent.
- Your rules stay in the browser you gave them in. Another browser does not have them.
- The browser tests run on Linux only, and so does Aperture Bot, whose sandbox needs Docker with Linux containers.

**Evidence:** `src/lib/acp/context.test.ts` and `src/lib/acp/http.test.ts` cover what is said and what is held back, in the agent protocol and in the older one. `scripts/test-external-agents-postgres.mjs` uses the built app, signed in: it selects code, gives a rule, reads the line under the box, sends, and compares it with what the agent received. The job "setup, tests and Agent Check" in `.github/workflows/ci.yml` runs on Windows and macOS.

## Phase 6.7 — Claude keeps its train of thought

This was not in the plan. It came up while the providers were checked, and nothing is built on it.

Claude thinks before every step of a run. Anthropic sends those thoughts along, sealed, and asks for them back with the result of a tool. Aperture threw them away. At each step Claude saw what it had called, but not why, and Aperture paid the full price for everything the run had already sent.

- **Its thoughts go back as they came**, in their place among its words and calls: in the editor, in server jobs, in Aperture Bot and in the bots' chats. A server that takes over a job has them too.
- **What was already sent is read back from Anthropic's cache**, at a twentieth of the price. The results of one step go back together, because Anthropic says that Claude otherwise asks for fewer files at once.
- **A run never depends on them.** A thought is tied to every word before it. When a long run shortens its older results, the thoughts from there on are left out, and only those. If Anthropic turns the others down all the same, the run asks once more without them and goes on as it used to. The server's log says so. Any other request that a provider does not take still ends the run (6.3).

What a run pays for its input, compared to before:

| Steps | With thoughts of 400 tokens a step | With thoughts of 1,500 |
| --- | --- | --- |
| 2 | 16% more | 41% more |
| 4 | 14% less | 17% more |
| 6 | 37% less | 12% less |
| 10 | 42% less | 18% less |

This is worked out at Anthropic's prices for a run that reads one file of 6,000 characters in each step. A run of two steps has 2 cents of input, so the 16% and 41% are less than a cent.

**Know before you use it:**

- It has not been tried with a real key. The stand-in used here refuses what Anthropic's documents say is refused, and nobody has checked it against Anthropic itself.
- Thoughts count as input tokens each time they go back, from the cache too. So a project's daily token limit and Aperture Bot's token budget are reached a little sooner.
- Whether Claude finishes more tasks this way is not measured. That needs the benchmark on a real model, and so a limit in dollars from the owner.
- Nobody can read the thoughts, Aperture included, and it shows none. They go to Anthropic only, never to a project's second model. While a server job runs they are kept with its steps, encrypted like those.
- Only Claude has this. Grok thinks between steps as well and loses it, because xAI takes thoughts back only through its newer Responses API, which Aperture does not use. The other providers' models are asked not to think, or, like Gemini, need only a signature back, which they get.

**Evidence:** `claude-blocks.test.ts` runs the real loop against a stand-in that seals every thought to all that came before it: runs of several steps, one long enough to be shortened, one where another model steps in halfway, one where the seals become void, one that changes servers, and the bots' chat. In the built app, signed in, a run of three steps, a second one in the same chat and one whose seals became void were tried the same way.

## Going live with this phase, and going back

The phase adds three migrations, 0051, 0052 and 0055, and the database is migrated while people still use the version before, 0.55.2. That one goes on working on the new schema, before the switch and after going back to it, and so does 0.55.1:

- **People keep working through the switch.** A tab that was open goes on with the new version, and one opened on the new version goes on with the one before. A job that the version before has started is finished by it. If that server is lost, the job fails after 15 minutes and can be retried, as before.
- **Going back keeps what was made in this phase**: files, chats, runs, jobs, and more project notes than the version before itself saves. That version shows no figures and has no second model, and a retried job starts from the beginning there. An account it deletes leaves nothing in the new tables either.
- **Do not go back past 0.55.1.** 0.55.0 cannot open the chat of a project with more notes than it allows (see 6.4).

**Evidence:** `scripts/test-upgrade-and-back-postgres.mjs` runs both built apps behind one address, signed in, with a job at work and a tab left open during the switch. Then the new version saves 60 project notes, and the older one opens them. It is part of the CI job "upgrade to this version and back".
