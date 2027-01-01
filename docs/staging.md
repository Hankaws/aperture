# The staging site

A copy of Aperture on real hosting, with its own database and made-up accounts, for testing a release before it reaches anyone. The owner approved a free one on 2026-12-23. Any cost needs a new approval.

## Setting it up

The owner does the steps that involve an account or a secret. Nobody pastes a secret into a chat, an issue or a file in this repository.

1. **Two new databases** on PostgreSQL 16 (default) or 18. Use the same major for both. For PostgreSQL 18, set the repository variable below. One is for the app and one is for the deletion journal. Both start empty. Never use a production database, or a copy of one.
2. **A new hosting project** that builds only the `staging` branch. Every build migrates the database it is given, so no other branch may see this one's `DATABASE_URL`.
3. **Settings for that project**, all new and none shared with production:

   | Name                                                                     | Value                                                   |
   | ------------------------------------------------------------------------ | ------------------------------------------------------- |
   | `DATABASE_URL`                                                           | the app database                                        |
   | `BETTER_AUTH_URL`                                                        | the staging address, exactly                            |
   | `BETTER_AUTH_SECRET`, `APERTURE_SECRETS_KEY`, `APERTURE_SCHEDULE_SECRET` | three different random values of at least 32 characters |
   | `VITE_AUTH_ENABLED`                                                      | `true`                                                  |
   | `APERTURE_MODEL`                                                         | `replay`, which costs nothing                           |

   After verifying this separate community deployment's isolation, set
   `APERTURE_DEPLOYMENT_MODE=self-hosted`. Leave every payment setting unset.

4. **Keep strangers out** with the host's own sign-in on every address of the project, and create its bypass secret for the tests.
5. **A repository Actions variable** (Settings → Secrets and variables → Actions → Variables), `APERTURE_STAGING_PG_MAJOR`: set to `18` for a PostgreSQL 18 staging app and journal, or leave unset / set to `16` for PostgreSQL 16. This variable must be at repository level, because GitHub selects the restore service image before environment-level variables are available. It is only read by the staging workflow.

   **A GitHub environment named `staging`**, limited to the `staging` branch, with:

   | Kind     | Name                               | Value                                                                                              |
   | -------- | ---------------------------------- | -------------------------------------------------------------------------------------------------- |
   | Variable | `APERTURE_STAGING_URL`             | the staging address, with no path                                                                  |
   | Variable | `APERTURE_STAGING_ID`              | a new random UUID in lowercase                                                                     |
   | Variable | `APERTURE_STAGING_LOAD`            | `true` only while load testing                                                                     |
   | Secret   | `APERTURE_STAGING_DATABASE_URL`    | the app database, with `sslmode=verify-full`. Its direct address: a pooled one cannot be backed up |
   | Secret   | `APERTURE_STAGING_BYPASS`          | the host's bypass secret                                                                           |
   | Secret   | `APERTURE_STAGING_SCHEDULE_SECRET` | the project's `APERTURE_SCHEDULE_SECRET`                                                           |

6. **The deletion journal**, once the first deploy has migrated the app database: follow [deletion-journal.md](deletion-journal.md) for the roles, the binding and the two `APERTURE_DELETION_LEDGER_*` settings. Until then the acceptance run reports deletion as **not tested**.

## Running the tests

Push the candidate to `staging`. The "Staging" workflow waits until the site is healthy on that commit, then runs the acceptance test, a backup and restore, and the load steps if they are switched on.

- The first run marks the empty database with `APERTURE_STAGING_ID`. Later runs require that mark.
- Every run makes two accounts of its own and deletes one. It stops before writing anything if the database holds an account it did not make.
- Sign-in with Google or X cannot be tested here. Those credentials exist only for the app on its live host.

## What counts as a pass

- **Acceptance:** the workflow is green _and_ its log does not say `NOT TESTED`.
- **Backup:** the log says `Staging backup and restore passed.` The run backs up the staging database with `pg_dump`, restores it into an empty PostgreSQL of the configured major on the runner, and compares every table's rows and the functions, triggers, constraints, indexes and sequences. Before acceptance and backup, the workflow verifies the app database, disposable restore target, pg_dump and pg_restore use the selected major. It only reads the staging database. It does not test the database host's own backups, or replaying the deletion journal onto a restored copy, which CI rehearses.
- **Load:** every step up to 100 people passes. A step fails with more than 1% errors, or if one in twenty requests takes over three seconds. The steps read pages, sessions and the database. They do not save files or run agents.
- **Distance:** put the site and its database in the same region. One save makes about fifteen trips to the database, one after the other. Measured on one server on 2026-12-24 with a 300 KB project: with the database on the same machine, 100 people saving every two seconds took under 40 ms for 19 saves in 20. With 30 ms to the database, one save took half a second, and 100 people waited three to five seconds.
- **More connections:** if the database has to be further away, set `APERTURE_DB_CONNECTIONS` on the server, 10 unless you say otherwise. Each server has two pools of that size, one of them for sign-in, and together they must stay under what the database allows (100 on a plain PostgreSQL). Measured on 2026-12-25 with 20 ms to the database and 100 people who save and run the agent: 40 instead of 10 brought 19 saves in 20 from 3.2 seconds to 0.6, and a run from 15 seconds to 6.7. With the database nearby it makes no difference.

## PostgreSQL versions

CI rehearses the staging acceptance and backup tools and encrypted recovery on PostgreSQL 16 and 18 with disposable databases. Existing deployments remain on 16 unless their owner chooses otherwise. This is not a rehearsal of an in-place PostgreSQL engine upgrade or a cross-major restore. Migrate production only after a separate tested cutover and rollback plan. With Docker, PostgreSQL 18 stores its data by default under `/var/lib/postgresql/18/docker` and mounts `/var/lib/postgresql`, unlike PostgreSQL 16's `/var/lib/postgresql/data`. Never reuse a PostgreSQL 16 data volume for 18. The CI services are fresh and ephemeral.

## The same on your own machine

`node scripts/load-agents.mjs` needs a build and the PostgreSQL that the other tests use (`APERTURE_STAGING_TEST_DATABASE_URL`). Each person saves the project, asks Composer and has a scheduled task come due, over and over. The model is a stand-in that thinks for a second and a half, so nothing is spent. `LOAD_PEOPLE=50,200` sets the steps and `LOAD_DELAY=20` moves the database 20 ms away.

Compare timer pauses on the same build with `LOAD_PEOPLE=100 LOAD_TIMER_MS=3000 node scripts/load-agents.mjs` and again with `LOAD_TIMER_MS=1500`. The harness pauses after each response. It accepts 500–10000 ms and defaults to 3000 ms. This does not change a deployed timer. Compare due-to-created time, end-to-end job time, failures and peak simultaneous model calls. Each timer count shows new admissions only. A count of 50 means the call filled its allowance. Smaller counts can include calls that resumed existing work.

For a local adaptive trial, run `LOAD_PEOPLE=100 LOAD_TIMER_LIMIT=150 node scripts/load-agents.mjs`. The default is off. After 50 new admissions, the harness waits at least half the base pause, then checks every 100 ms for room for 50 more model calls. A shortened pause must be followed by a full one. Pauses under 1000 ms are never shortened. The limit only controls early polling. Normal ticks still run, and other work can start between samples, so peak concurrency may exceed the threshold. Compare multiple trials on the same machine before drawing conclusions.

To cap simulated model work, set `LOAD_MODEL_SLOTS=150` alongside either timer setting. Zero (default) leaves the stand-in unlimited. Extra requests wait in arrival order until an active response closes. Compare peak waiting requests and job latency alongside active calls. This limit applies only to the local stand-in and does not limit calls to a real provider.

Measured on 2026-12-25 on one machine with four cores: with 200 people at once and the database next to it, nothing failed. 19 saves in 20 took under 0.7 seconds, and a run took 1.7 seconds longer than with 25 people.

## Check by hand

With a real model key and a small provider-side limit, start a long Composer run and press Stop. The provider's own usage page must show the call ending then, not when the turn would have. With stand-ins for the agent and the model this passed on 2026-12-23, after the fix in Phase 5.27 of [phase-5-integration.md](phase-5-integration.md). No real provider has been tried.

## Taking it down

Delete the hosting project, both databases, the GitHub environment and the `staging` branch. Nothing in it needs keeping.
