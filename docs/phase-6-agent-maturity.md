# Phase 6 — Agent maturity

Phase 6 makes the agent more reliable and easier to measure. The owner accepted the order below on 23 December 2026. Everything here is a draft on top of Phase 5.26 (#606): building it is not a reason to merge or deploy, and the release checks in [phase-5-integration.md](phase-5-integration.md) still come first.

| Slice | What | State |
| --- | --- | --- |
| 6.1 | Measure whether the agent finishes a task | Draft |
| 6.2 | Jobs that survive a server restart | Draft |
| 6.3 | Provider failures | Next |
| 6.4 | Finding the right code and notes | Planned |
| 6.5 | Show what a run did and cost | Planned |
| 6.6 | Outside agents and other computers | Planned |

## Phase 6.1 — Measure the agent

The check benchmark says whether a bad edit is caught. Nothing said whether the agent gets a job done.

- **Twelve small jobs, graded without asking the agent.** `npm run bench:agent` gives each one to the real agent loop, a plan turn and then a build turn. The result is graded with tests the agent never sees, the project's own tests, and the Parses, Imports and Types checks. It prints completion, model calls, retries, tokens and time for each job.
- **Every job is checked first.** A known correct answer has to pass and a believable wrong one has to fail, or the unit tests do.
- **Free in CI.** A scripted model plays the part of a real one. Seven of the scripts go wrong first and carry on only if the loop tells them what they need. With the loop's "your tests fail" message removed, two of the twelve jobs stop finishing and the command fails.
- **Code search is held to its score.** `npm run bench:search` asks the 35 existing questions of one fixed commit, so new files cannot move the result. Today the agent is shown the right file for 9 of 18 development questions and 8 of 17 held-out ones.

**Know before you use it:**

- The scripted score, 12 of 12, says that the loop works. It says nothing about how good a real model is.
- A real model runs only by hand, with a key and a token limit, and never in CI. None has been run: that needs a spending limit from the owner. The limit stops the next call, so the last one can go past it.
- Tokens in a scripted run are an estimate, four characters each. Time is printed and not compared.
- Code a real model writes runs in a separate process that has no environment and can read no files but the test runner. Node 22 cannot also close the network to it.

**Fixed on the way:** a model often sends several edits at once. When one of them matched nothing in the file, the turn ended with the others, and neither the model nor the person was told. Now the model hears which edit was refused and can put it right. That takes one more call.

**Found on the way:** when a project already has failing tests, the loop tells the agent that its own edits do not pass and spends one more model call on it. It costs that extra call in three of the four `harbor-api` jobs. The editor's own check tells old failures from new ones; the server's does not.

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
- Steps hold the project's code. They go when the job is done, stopped or deleted, and a failed job keeps them as long as the job itself, 30 days at most.
- During an upgrade, jobs claimed by the previous version keep the 15-minute rule.

**Evidence:** `scripts/test-job-recovery-postgres.mjs` kills one of two built servers in the middle of a paid job. The other finishes it, the model stand-in sees three calls (one finished, one cut off, that one again), and the account shows one run. `journal.test.ts` cuts three benchmark jobs at every possible step and gets the same edits each time. `test-jobs-postgres.mjs` races six workers for a lost job.
