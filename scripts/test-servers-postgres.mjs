/**
 * Two copies of the built app on one real PostgreSQL database, as a deployment
 * runs. Build first. Checks what one process cannot show: overlapping schedule
 * timers, a job stopped while the other server runs it, and every database
 * connection dropping at once. Replay model, synthetic owners, loopback only.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { stagingSchema, stagingUrl } from "./staging-db.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PORTS = [8141, 8142];
const secret = randomBytes(32).toString("hex");
const timer = randomBytes(32).toString("hex");

/** Forwards to the test database, so its connections can be cut as a failover cuts them. */
async function databaseProxy() {
  const target = stagingUrl();
  const sockets = new Set();
  const server = net.createServer((inbound) => {
    const outbound = net.connect(Number(target.port || 5432), "127.0.0.1");
    for (const [from, to] of [
      [inbound, outbound],
      [outbound, inbound],
    ]) {
      sockets.add(from);
      from.pipe(to);
      from.on("error", () => to.destroy());
      from.on("close", () => {
        sockets.delete(from);
        to.destroy();
      });
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const cut = () => {
    const count = sockets.size / 2;
    for (const socket of sockets) socket.destroy();
    return count;
  };
  return { port: server.address().port, cut, close: () => (cut(), server.close()) };
}

function startServer(port, databaseUrl, delay) {
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(
    "node",
    [
      "scripts/with-app-env.mjs",
      "vite",
      "preview",
      "--bypass-lock",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--strictPort",
    ],
    {
      cwd: ROOT,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: `${ROOT}node_modules/.bin:${process.env.PATH}`,
        HOME: process.env.HOME,
        DATABASE_URL: databaseUrl,
        BETTER_AUTH_URL: base,
        BETTER_AUTH_SECRET: secret,
        VITE_AUTH_ENABLED: "true",
        APERTURE_MODEL: "replay",
        APERTURE_REPLAY_DELAY_MS: String(delay),
        APERTURE_SCHEDULE_SECRET: timer,
      },
    },
  );
  let log = "";
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk) => (log = (log + chunk).slice(-4000)));
  const alive = () => child.exitCode === null && child.signalCode === null;
  return {
    alive,
    log: () => log,
    health: () =>
      fetch(`${base}/api/health`, { signal: AbortSignal.timeout(8000) }).then(
        (reply) => reply.status,
        () => 0,
      ),
    async tick() {
      const reply = await fetch(`${base}/api/schedules`, {
        method: "POST",
        headers: { authorization: `Bearer ${timer}` },
        signal: AbortSignal.timeout(20_000),
      });
      assert.equal(reply.status, 200);
      return reply.json();
    },
    stop() {
      if (alive()) process.kill(-child.pid, "SIGTERM");
    },
  };
}

async function until(what, check, ms = 30_000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(150)) {
    const value = await check();
    if (value) return value;
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const db = await stagingSchema();
const proxy = await databaseProxy();
const servers = [];
try {
  const url = new URL(db.url);
  url.port = String(proxy.port);
  const owners = ["ann", "bob"];
  const projects = [];
  for (const id of owners)
    projects.push(await db.owner(id, { "src/a.ts": `export const owner = "${id}";\n` }));
  // The second server answers slowly, so its jobs can be stopped while they run.
  servers.push(startServer(PORTS[0], url.href, 0), startServer(PORTS[1], url.href, 400));
  const [quick, slow] = servers;
  await Promise.all(
    servers.map((server) =>
      until("a healthy server", async () => {
        assert(server.alive(), "A server exited while starting");
        return (await server.health()) === 200;
      }),
    ),
  );
  const schedule = (owner, project) =>
    db.rows(
      "insert into project_schedules(id,user_id,project_id,instruction,every_minutes,next_run) values($1,$2,$3,'Fix the bug',15,now()-interval '1 minute') on conflict (id) do update set next_run=excluded.next_run",
      [`sched_${owner}`, owner, project],
    );
  const jobs = () =>
    db.rows("select id,user_id,project_id,status,result_text from user_jobs order by user_id");
  const settled = () =>
    until("scheduled jobs to finish", async () => {
      const rows = await jobs();
      return rows.length && rows.every((r) => !["queued", "running"].includes(r.status)) && rows;
    });

  // Both servers' timers fire together, several times over.
  await Promise.all(owners.map((owner, i) => schedule(owner, projects[i])));
  const ticks = await Promise.all(
    Array.from({ length: 5 }, () => servers.map((server) => server.tick())).flat(),
  );
  assert.equal(
    ticks.reduce((sum, tick) => sum + tick.queued, 0),
    2,
  );
  assert(ticks.every((tick) => tick.failed === 0));
  const done = await settled();
  assert.deepEqual(
    done.map((r) => [r.user_id, r.project_id, r.status]),
    owners.map((owner, i) => [owner, projects[i], "done"]),
  );
  assert.deepEqual(
    await db.rows(
      "select user_id,count(*)::int n from user_job_events where event='completed' group by 1 order by 1",
    ),
    owners.map((user_id) => ({ user_id, n: 1 })),
  );
  console.log("Two servers' timers ran each owner's schedule once.");

  // Many schedules due at one time: a call of the timer takes fifty, the next one the rest.
  await db.rows("delete from user_jobs");
  const crowd = Array.from({ length: 60 }, (_, i) => `crowd_${i}`);
  for (const id of crowd) await schedule(id, await db.owner(id));
  assert.deepEqual(await quick.tick(), { checked: 50, queued: 50, failed: 0, continued: 0 });
  assert.equal((await quick.tick()).queued, 10);
  const all = await settled();
  assert.deepEqual(
    [all.length, new Set(all.map((r) => r.user_id)).size, all.every((r) => r.status === "done")],
    [60, 60, true],
  );
  // The same when a server ended before it began what it had queued.
  await db.rows(
    `update user_jobs set status='queued',slot=0,job_claimed_at=null,job_seen_at=null,finished_at=null,result_memory_receipt=null,
       payload=json_build_object('projectId',project_id,'mode','composer','phase','skip',
         'instruction','Fix the bug','history','[]'::json,'unattended',true,
         'files',json_build_array(json_build_object('path','src/a.ts','content','export {};')))`,
  );
  assert.equal((await quick.tick()).queued, 0);
  const begun = async () => (await jobs()).filter((r) => r.status !== "queued").length;
  // The call answers once it has handed them over, and a slow machine takes a while to begin them all.
  await until(
    "one call of the timer to begin fifty of sixty jobs",
    async () => (await begun()) >= 50,
  );
  await wait(1000);
  assert.equal(await begun(), 50, "One call of the timer began more than fifty waiting jobs");
  await quick.tick();
  assert((await settled()).every((r) => r.status === "done"));
  await db.rows("delete from user_jobs");
  await db.rows("delete from project_schedules where user_id like 'crowd_%'");
  console.log("Sixty jobs due or waiting at one time all ran, in two calls of the timer.");

  // Stopped elsewhere while the slow server runs it: stays stopped, publishes
  // nothing. First time a full run there, to wait longer than one would take.
  await db.rows("delete from user_jobs");
  await schedule("ann", projects[0]);
  const from = Date.now();
  assert.equal((await slow.tick()).queued, 1);
  assert.equal((await settled())[0].status, "done");
  const fullRun = Date.now() - from;
  assert(fullRun > 1000, `The slow server took only ${fullRun}ms`);
  await db.rows("delete from user_jobs");
  await schedule("ann", projects[0]);
  assert.equal((await slow.tick()).queued, 1);
  await until("the slow server to start", async () => (await jobs())[0]?.status === "running");
  await db.rows("update user_jobs set status='stopped',finished_at=now()");
  await quick.tick();
  await wait(fullRun + 1000);
  assert.deepEqual(
    (await jobs()).map((r) => [r.status, r.result_text]),
    [["stopped", null]],
  );
  console.log(`A job stopped from elsewhere stayed stopped (a full run takes ${fullRun}ms).`);

  // Every database connection drops, repeatedly, under constant requests.
  let asking = true;
  const statuses = { 200: 0, 503: 0 };
  const load = servers.flatMap((server) =>
    Array.from({ length: 6 }, async () => {
      while (asking && server.alive()) {
        const status = await server.health();
        statuses[status] = (statuses[status] ?? 0) + 1;
      }
    }),
  );
  let cut = 0;
  for (let i = 0; i < 8; i++) {
    await wait(300);
    cut += proxy.cut();
  }
  asking = false;
  await Promise.all(load);
  assert(cut > 0, "no connection was open to cut");
  for (const server of servers) assert(server.alive(), "A server died with its connections");
  assert.deepEqual(Object.keys(statuses).sort(), ["200", "503"], JSON.stringify(statuses));
  await Promise.all(
    servers.map((server) => until("recovery", async () => (await server.health()) === 200)),
  );
  await db.rows("delete from user_jobs");
  await schedule("bob", projects[1]);
  assert.equal((await quick.tick()).queued, 1);
  assert.equal((await settled())[0].status, "done");
  console.log(`Both servers outlived ${cut} dropped connections and ran the next job.`);
} catch (error) {
  for (const server of servers) console.error(server.log());
  throw error;
} finally {
  for (const server of servers) server.stop();
  proxy.close();
  await db.drop();
}
