/**
 * Competing workers on a real PostgreSQL server. The Node suite runs on an
 * embedded database with one connection, where two workers can never actually
 * overlap. Each worker here has its own pool, through the same guard, claim,
 * slot, schedule and result code the app uses. Synthetic data only.
 */
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { setTimeout as wait } from "node:timers/promises";
import pg from "pg";
import { reserveFounding } from "../src/lib/billing/founding.ts";
import { withBillingOperation } from "../src/lib/billing/operation-lock.ts";
import { claimQueuedJob, holdsClaim } from "../src/lib/jobs/claim.ts";
import { recoverAbandonedJobs } from "../src/lib/jobs/recover.ts";
import { completeComposerJob } from "../src/lib/jobs/results.server.ts";
import { enqueueOccurrence } from "../src/lib/jobs/schedule.ts";
import { insertQueuedJob, retryQueuedJob } from "../src/lib/jobs/slots.ts";
import { loadProgress, markCounted, saveStep } from "../src/lib/jobs/steps.ts";
import { createRuntimePostgresPool, guardedAuthPool } from "../src/lib/runtime-postgres.server.ts";
import {
  checkoutRuntimeConnection,
  isRuntimeDatabaseUnavailable,
} from "../src/lib/runtime-database.ts";
import { stagingSchema } from "./staging-db.mjs";

const WORKERS = 6;
const ROUNDS = 20;
process.env.BETTER_AUTH_SECRET ??= "staging-rehearsal-only-not-a-real-secret";

const db = await stagingSchema();
const pools = [];
function worker(application = "aperture_rehearsal") {
  const url = new URL(db.url);
  url.searchParams.set("application_name", application);
  const pool = createRuntimePostgresPool(url.href);
  pools.push(pool);
  const query = async (text, params) => {
    const connection = await checkoutRuntimeConnection(pool);
    try {
      return (await connection.query(text, params)).rows;
    } finally {
      connection.release();
    }
  };
  return Object.assign(query, { pool });
}
const workers = Array.from({ length: WORKERS }, () => worker());
const all = (run) => Promise.all(workers.map((query, i) => run(query, i)));
const one = async (text, params) => Object.values((await db.rows(text, params))[0])[0];
let seq = 0;
const job = (userId, projectId) => ({
  id: `job_${++seq}`,
  userId,
  projectId,
  kind: "composer",
  agentId: null,
  instruction: "rehearse",
  payload: {},
});
const clear = () => db.rows("delete from user_jobs");
const wins = (list) => list.filter(Boolean).length;

try {
  console.log("PostgreSQL", await one("show server_version"));
  // Six independent pools race for the final two places in each plan.
  const buyers = Array.from({ length: 60 }, (_, i) => "buyer-" + i);
  for (const buyer of buyers) await db.owner(buyer);
  for (const plan of ["pro", "team"]) {
    let accepted = 0;
    for (let start = 0; start < buyers.length; start += WORKERS) {
      const results = await all(async (query, i) => {
        const userId = buyers[start + i];
        const sql = { query };
        return withBillingOperation(sql, userId, "checkout", async (operation) => {
          try {
            await reserveFounding(sql, { userId, plan, operationId: operation.id });
            return true;
          } catch (error) {
            if (!String(error).includes("No founding place is available")) throw error;
            return false;
          }
        });
      });
      accepted += wins(results);
    }
    assert.equal(accepted, 50);
    assert.equal(
      await one("select count(distinct user_id)::int from founding_slots where plan=$1", [plan]),
      50,
    );
  }
  console.log("Founding reservations passed: 60 buyers, 50 distinct accounts per plan.");
  const ann = await db.owner("ann");
  const bob = await db.owner("bob");

  // One job, many workers: exactly one claims it.
  for (let round = 0; round < ROUNDS; round++) {
    const next = job("ann", ann);
    assert.equal(await insertQueuedJob(workers[0], next, 3), true);
    assert.equal(wins(await all((q) => claimQueuedJob(q, next, null))), 1);
    await clear();
  }
  // The plan's cap holds when starts race, and one owner never uses another's slots.
  for (let round = 0; round < ROUNDS; round++) {
    const starts = await all((q, i) =>
      insertQueuedJob(q, i % 2 ? job("ann", ann) : job("bob", bob), 2),
    );
    assert.equal(wins(starts), 4);
    assert.deepEqual(
      await db.rows("select user_id,count(*)::int n from user_jobs group by 1 order by 1"),
      [
        { user_id: "ann", n: 2 },
        { user_id: "bob", n: 2 },
      ],
    );
    await clear();
  }
  console.log("Single claim and plan cap passed.");

  // A project's own parallel limit holds across workers claiming different jobs.
  await db.rows(
    "insert into project_budgets(user_id,project_id,parallel_jobs) values('ann',$1,2),('bob',$2,1)",
    [ann, bob],
  );
  for (let round = 0; round < ROUNDS; round++) {
    const queued = [];
    for (let i = 0; i < WORKERS; i++) queued.push(i < 4 ? job("ann", ann) : job("bob", bob));
    for (const next of queued) assert(await insertQueuedJob(workers[0], next, WORKERS));
    await all((q, i) => claimQueuedJob(q, queued[i], null));
    assert.deepEqual(
      await db.rows(
        "select user_id,count(*)::int n from user_jobs where status='running' group by 1 order by 1",
      ),
      [
        { user_id: "ann", n: 2 },
        { user_id: "bob", n: 1 },
      ],
    );
    await clear();
  }
  // Reservations never add up to more than the day's limit.
  await db.rows("update project_budgets set parallel_jobs=null,daily_tokens=1000");
  const reserve = (q) =>
    q("select reserve_project_call('ann',$1,100,0)::text as day", [ann]).then((r) => r[0].day);
  const reserved = (await Promise.all(Array.from({ length: 5 }, () => all(reserve)))).flat();
  assert.equal(wins(reserved), 10);
  assert.equal(await one("select used_tokens::int from project_budgets where user_id='ann'"), 1000);
  assert.equal(await one("select used_tokens::int from project_budgets where user_id='bob'"), 0);
  // Callers that waited over midnight meet a row already on the next day.
  await db.rows("update project_budgets set usage_day=usage_day+1 where user_id='ann'");
  assert.equal(wins(await all(reserve)), 0);
  assert.equal(await one("select used_tokens::int from project_budgets where user_id='ann'"), 1000);
  await db.rows("delete from project_budgets");
  console.log("Parallel limits and daily budget passed.");

  // Overlapping timer calls start one occurrence, and the next one is in the future.
  const revision = await one("select revision::text from project_workspaces where user_id='ann'");
  for (let round = 0; round < ROUNDS; round++) {
    await db.rows(
      "insert into project_schedules(id,user_id,project_id,instruction,every_minutes,next_run) values('s','ann',$1,'x',15,now()-interval '40 minutes')",
      [ann],
    );
    const ticks = await all((q, i) =>
      enqueueOccurrence(q, {
        id: "s",
        userId: "ann",
        projectId: ann,
        revision,
        jobId: `tick_${round}_${i}`,
        instruction: "x",
        payload: "x",
        cap: 3,
      }),
    );
    assert.equal(wins(ticks), 1);
    assert.equal(await one("select count(*)::int from user_jobs"), 1);
    assert.equal(await one("select next_run>now() from project_schedules"), true);
    await clear();
    await db.rows("delete from project_schedules");
  }
  console.log("Overlapping schedule ticks passed.");

  // Stop against claim, in either order, always ends stopped. A worker that lost
  // its claim cannot publish over the retry that replaced it.
  const result = (text) => ({ ok: true, text, edits: [] });
  for (let round = 0; round < ROUNDS; round++) {
    const next = job("ann", ann);
    await insertQueuedJob(workers[0], next, 3);
    const stop = (q) =>
      q(
        "update user_jobs set status='stopped',finished_at=now() where id=$1 and user_id=$2 and status in ('queued','running','paused')",
        [next.id, next.userId],
      );
    await Promise.all([claimQueuedJob(workers[1], next, null), stop(workers[2])]);
    assert.equal(await one("select status from user_jobs"), "stopped");
    assert.equal(wins(await all((q) => retryQueuedJob(q, next, 3))), 1);
    const old = { ...next, claimedAt: await claimQueuedJob(workers[1], next, null) };
    assert.equal(await holdsClaim(workers[1], old), true);
    await stop(workers[2]);
    assert.equal(await holdsClaim(workers[1], old), false);
    assert.equal(await retryQueuedJob(workers[3], next, 3), true);
    const fresh = { ...next, claimedAt: await claimQueuedJob(workers[3], next, null) };
    const published = await Promise.all([
      completeComposerJob(workers[1], old, result("old")),
      completeComposerJob(workers[3], fresh, result("fresh")),
    ]);
    assert.deepEqual(published, [false, true]);
    await clear();
  }
  console.log("Stop, retry and stale worker passed.");

  // Every worker notices that a job's server is gone, while that server wakes up and
  // tries to save. One takes the job over, with every step saved until then and none after.
  for (let round = 0; round < ROUNDS; round++) {
    const next = job("ann", ann);
    await insertQueuedJob(workers[0], next, 3);
    await claimQueuedJob(workers[0], next, null);
    const [{ at }] = await db.rows(
      "update user_jobs set job_seen_at=now()-interval '61 seconds',job_claimed_at=now()-interval '90 seconds' returning job_claimed_at::text as at",
    );
    const old = { ...next, claimedAt: at };
    assert.equal(await saveStep(workers[0], old, "model#1", 1), true);
    const scope = { userId: "ann", projectId: ann };
    const errors = { stale: "stale", agent: "agent" };
    const [late, ...found] = await Promise.all([
      saveStep(workers[0], old, "model#2", 2),
      ...workers.slice(1).map((q, i) => recoverAbandonedJobs(q, i % 2 ? scope : null, errors)),
    ]);
    // A row the late save had locked is skipped: the next look finds it.
    const taken =
      found.flat().length || (await recoverAbandonedJobs(workers[1], null, errors)).length;
    assert.equal(taken, 1);
    assert.equal(found.flat().length <= 1, true);
    assert.equal(await one("select recoveries from user_jobs"), 1);
    const claims = await all((q) => claimQueuedJob(q, next, null));
    assert.equal(wins(claims), 1);
    const fresh = { ...next, claimedAt: claims.find(Boolean) };
    const { steps } = await loadProgress(workers[2], fresh);
    assert.deepEqual([...steps.values()].sort(), late ? [1, 2] : [1]);
    assert.equal(await saveStep(workers[0], old, "model#3", 3), false);
    // A late worker cannot bill the recovered job. Only one update per model wins.
    assert.equal(await markCounted(workers[0], old, "first"), false);
    assert.equal(wins(await all((q) => markCounted(q, fresh, "first"))), 1);
    await workers[0]("update user_jobs set status='stopped', finished_at=now() where id=$1", [
      next.id,
    ]);
    assert.equal(await markCounted(workers[0], fresh, "first"), false);
    assert.equal(wins(await all((q) => markCounted(q, fresh, "second"))), 1);
    await clear();
  }
  console.log("Taking over a lost server's job passed.");

  // Deleting the account ends a claim held by another worker.
  const last = job("bob", bob);
  await insertQueuedJob(workers[0], last, 3);
  const held = { ...last, claimedAt: await claimQueuedJob(workers[0], last, null) };
  assert.equal(await holdsClaim(workers[1], held), true);
  await db.rows("select * from aperture_purge_account('bob')");
  assert.equal(await holdsClaim(workers[1], held), false);
  console.log("Account deletion passed.");

  // Lost connections: idle, inside a statement, and between a transaction's statements.
  const lossy = worker("aperture_lossy");
  await lossy("select 1");
  const transaction = await guardedAuthPool(lossy.pool).connect();
  await transaction.query("begin", []);
  const sleeping = assert.rejects(lossy("select pg_sleep(10)"));
  await wait(200);
  assert((await db.dropConnections("aperture_lossy")) >= 2);
  await sleeping;
  await wait(200);
  await assert.rejects(transaction.query("select 1", []), isRuntimeDatabaseUnavailable);
  transaction.release();
  assert.equal((await lossy("select 1 as ok"))[0].ok, 1);
  console.log("Lost connections failed their own requests only.");

  // What the guard costs, and what a full pool does. Timings are printed, not
  // asserted: a shared CI runner is no staging server.
  const plain = new pg.Pool({ connectionString: db.url });
  pools.push(plain);
  const time = async (run) => {
    const taken = [];
    await Promise.all(
      Array.from({ length: 40 }, async () => {
        for (let i = 0; i < 25; i++) {
          const from = performance.now();
          await run();
          taken.push(performance.now() - from);
        }
      }),
    );
    taken.sort((a, b) => a - b);
    return [0.5, 0.95].map(
      (p) => `p${p * 100} ${taken[Math.floor(taken.length * p)].toFixed(1)}ms`,
    );
  };
  const read = ["select id from user_projects where user_id=$1", ["ann"]];
  await time(() => plain.query(...read));
  console.log("40 callers, unguarded:", ...(await time(() => plain.query(...read))));
  console.log("40 callers, guarded:  ", ...(await time(() => workers[0](...read))));
  const busy = Array.from({ length: 10 }, () => lossy("select pg_sleep(6)"));
  await assert.rejects(lossy("select 1"), isRuntimeDatabaseUnavailable);
  await Promise.all(busy);
  assert.equal((await lossy("select 1 as ok"))[0].ok, 1);
  console.log("A full pool refused after its wait and then recovered.");
} finally {
  await Promise.allSettled(pools.map((pool) => pool.end()));
  await db.drop();
}
