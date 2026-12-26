# Phase 8.4 — Local load and soak checks, with recorded limits

This slice adds a repeatable load and soak check that runs entirely on one computer, against a
disposable database in memory (PGLite), and records what it saw. It contacts no site, no hosted
database and no outside service. **Every number below is a local disposable PGLite measurement on
one machine. None of them is a production capacity claim.**

## Running it

```sh
node --experimental-strip-types --expose-gc scripts/load-soak-check.ts
node --experimental-strip-types --expose-gc scripts/load-soak-check.ts --json
node --experimental-strip-types scripts/load-soak-check.ts --people 64 --rounds 10 --ops 800
```

- `--people` is how many workers send work at once in the burst (default 32, at most 500).
- `--rounds` is the number of soak rounds (default 6, at most 100), and `--ops` the mixed
  operations in each round (default 400, at most 20,000).
- `--json` prints the whole report as JSON.
- `--expose-gc` lets the check collect garbage before each memory sample. Without it, memory
  samples include garbage not yet collected, and the growth swings up and down between rounds.
- Exit 0 when every budget and invariant held, 1 when something went over, and 2 for bad
  arguments or a refused target.

**Local only.** The check takes no database address and does not read `DATABASE_URL`. An optional
`--target` is accepted only when it is an http or https address on this computer (localhost,
127.0.0.0/8 or ::1) without a user name or password. Any other address, the live site included, is
refused with exit 2 before anything runs, and the refusal does not repeat the address. While the
check runs, `fetch` and socket connections to anything but this computer are refused as well.

## What it does

The database is made in the process with the migrations of this folder (`emptyDatabase`), filled
with 8 made-up accounts, each with a project of about 20 KB and a bot chat, and closed at the end.

**Burst**, with the workers sending at once:

| Workload | What runs | What is checked |
| --- | --- | --- |
| `rate-limit` | The shared rate-limit count (`countWith`) for Composer, 24 a minute, from several workers per account at the same moment | No account is let through more than 24 times, each reaches 24, and each account has a count of its own |
| `projects-and-chats` | Project saves on the revision last read (a save that lost a race reads again, as the editor does), project reads, bot chat writes and reads | Every project was saved at least once |
| `job-slots` | 12 background job starts at once for one account (`insertQueuedJob`), with 1 slot and with 3 | Exactly 1 or 3 are queued, no more are live, and no slot is shared |
| `health` | Reading the migration record and making the `/api/health` report (`healthReport`) | The report says the database is well |

**Soak**: rounds of mixed work (rate-limit counts for saves, project saves and reads, chat writes
and health reports), with the job-slot race repeated every second round. Memory (heap used,
resident, and memory outside the JavaScript heap, which includes PGLite's WebAssembly memory) is
sampled before the first round and after each round.

For each workload the report gives the number of operations, how many failed, operations per
second, and p50, p95, p99 and the longest latency (nearest rank). A refusal that the rules call
for, such as a rate-limit count over the limit or a job start with no free slot, is not a failure.

## Proposed budgets

| Budget | Proposed | Where it comes from |
| --- | --- | --- |
| Failed operations | at most 1% | The staging load steps in [staging.md](staging.md) |
| p95 latency | at most 3000 ms | The staging load steps in [staging.md](staging.md) |
| p99 latency | at most 5000 ms | A proposal for this check |
| Heap growth over the soak | at most 64 MiB | A proposal for this check |
| Resident memory growth over the soak | at most 256 MiB | A proposal for this check |

None of these is approved by the owner.

## Recorded local measurements

Run on 25 December 2026 on this build machine (8 cores, Node v22.23.5), default settings: 32
workers in the burst, 6 soak rounds of 400 operations. Three runs with `--expose-gc`:

| Workload | Operations | Failed | Per second | p50 ms | p95 ms | p99 ms |
| --- | --- | --- | --- | --- | --- | --- |
| Burst: rate-limit | 2304 | 0 | 1405–1410 | 21.9–22.0 | 27.5–27.7 | 28.4–30.4 |
| Burst: projects-and-chats | 640 | 0 | 2169–2245 | 12.7–13.1 | 24.3–25.6 | 25.8–30.4 |
| Burst: job-slots | 24 | 0 | 896–953 | 7.6–8.1 | 12.1 | 12.6 |
| Burst: health | 320 | 0 | 2892–3008 | 9.8–10.0 | 12.5–13.2 | 16.4–17.1 |
| Soak rounds 1–6 | 400–424 each | 0 | 1757–1858 | 8.3–8.6 | 9.6–11.2 | 9.8–15.1 |

- Memory over the 6 soak rounds, after garbage collection: heap +0.1 MiB, resident +0.4 to
  +0.5 MiB, outside the heap +0.4 MiB. Without `--expose-gc`, one run showed heap +5.6 MiB and
  resident −34.2 MiB, because garbage collection ran in the middle of the soak.
- Invariants, in every run: each of the 8 accounts was let through exactly 24 times out of 288
  Composer counts sent at once; 12 starts at once queued exactly 1 job with 1 slot and exactly 3
  with 3 slots, in the burst and in soak rounds 2, 4 and 6; 16 rate-limit rows were left after the
  soak.
- A whole run took about 5.4–5.5 seconds.

These are disposable PGLite measurements on one machine, in one process. They say that the
limits held and that memory stayed flat over a short soak here. They do not say how many people a
deployed site can serve.

## The existing load scripts

- `scripts/staging-load.mjs` steps up the people on the staging site (10, 25, 50, 100) and stops
  at the first step with more than 1% errors or a p95 over three seconds. It reads pages, sessions
  and the database. See [staging.md](staging.md).
- `scripts/load-agents.mjs` puts many people on the built app and a real PostgreSQL on this
  machine: each saves the project, asks Composer and has a scheduled task come due, with a model
  stand-in on loopback. `LOAD_PEOPLE`, `LOAD_SECONDS` and `LOAD_DELAY` set the steps.
- The new check is smaller and needs neither a build, a browser nor PostgreSQL, so it can run
  anywhere, and a short version of it runs in `npm test`
  (`src/lib/ops/load-soak.test.ts`). It exercises the database primitives directly, not the HTTP
  server.

## Known bottlenecks and documented limits

- **Database connections.** Each server has two pools of `APERTURE_DB_CONNECTIONS` connections,
  10 unless set, one of them for sign-in, and together they must stay under what the database
  allows (100 on a plain PostgreSQL). With the database far away, waiting for a connection is the
  bottleneck: [staging.md](staging.md) records that with 20 ms to the database and 100 people, 40
  instead of 10 brought 19 saves in 20 from 3.2 seconds to 0.6. PGLite in memory has one
  connection and no network, so this check cannot show pool waiting.
- **Distance to the database.** One save makes about fifteen trips to the database, one after the
  other. With 30 ms to the database, one save took half a second, and 100 people waited three to
  five seconds ([staging.md](staging.md)).
- **Rate limits.** Calls per person per minute, counted in the shared `rate_limit_counts` table:
  Composer 24, saves 60, opening a project 60, public pull request checks 6. The check confirmed
  that concurrent counts never let an account past its limit.
- **Background jobs.** One live background job per account on Hobby and Pro, 3 on Team. The slot
  insert and the unique index on live slots kept the cap under 12 starts at once.
- **Memory.** PGLite holds its database in WebAssembly memory, about 300 MiB outside the
  JavaScript heap here. Heap growth stayed near zero over the short soak with garbage collection.
- **Single process.** PGLite runs queries one after the other in this process, so latencies here
  include waiting behind other workers, but not network or lock waits between servers.

## What still needs a real run

Before anyone claims production capacity:

- The staging load steps (`scripts/staging-load.mjs`) on the staging site with its own
  PostgreSQL, up to 100 people.
- `scripts/load-agents.mjs` against a real PostgreSQL, with and without distance to the database,
  and with the connection pool set as production sets it.
- A longer soak on a built app with PostgreSQL, watching memory and connections over time.
- Several server copies at once, as the "background work across servers" check does for jobs.

Nothing here merges, deploys, publishes or changes a live setting. Live commercial sales stay off,
and legacy Paddle stays inactive.
