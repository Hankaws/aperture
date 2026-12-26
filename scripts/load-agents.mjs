/**
 * Many people at work at once, on the built app and a real PostgreSQL database: each saves the
 * project, asks Composer and has a scheduled task come due. Build first. The model is a stand-in
 * on loopback that thinks for a moment, so nothing is spent and nobody else is reached.
 *
 *   LOAD_PEOPLE   people at each step (default 25,100)
 *   LOAD_SECONDS  how long new work starts at each step (default 12)
 *   LOAD_DELAY    milliseconds to the database and back (default 0, on this machine)
 *   LOAD_TIMER_MS  pause between timer requests (default 3000, range 500–10000)
 *   LOAD_TIMER_LIMIT  opt in to faster polling with a soft model-call limit (default 0, off)
 *   LOAD_MODEL_SLOTS  maximum simultaneous stand-in calls (default 0, unlimited)
 *   LOAD_ONLY     some of save,run,job (default all three)
 *
 * What the editor sends is recorded once in a browser, then sent for everyone.
 */
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import http from "node:http";
import net from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import { chromium } from "playwright";
import pg from "pg";
import { admin, cleanUp, database, SCHEDULE_SECRET, serve } from "./rehearsal.mjs";
import { modelSlots } from "./agent-load-slots.mjs";
import { pauseTimer } from "./agent-load-timer.mjs";
import { compose, signIn } from "./smoke-projects.mjs";
import { createStagingAccounts } from "./staging-target.mjs";
import { testBrowserOptions } from "./test-browser.mjs";
import { savedDemo } from "./work-journey.mjs";

const steps = (process.env.LOAD_PEOPLE ?? "25,100").split(",").map(Number);
const seconds = Number(process.env.LOAD_SECONDS ?? 12);
const delay = Number(process.env.LOAD_DELAY ?? 0);
const timerMs = Number(process.env.LOAD_TIMER_MS ?? 3000);
assert(Number.isInteger(timerMs) && timerMs >= 500 && timerMs <= 10000, "Invalid timer pause");
const limit = Number(process.env.LOAD_TIMER_LIMIT ?? 0);
assert(Number.isSafeInteger(limit) && limit >= 0, "Invalid timer limit");
const only = (process.env.LOAD_ONLY ?? "save,run,job").split(",");
assert(
  steps.every((n) => Number.isInteger(n) && n > 0 && n <= 500),
  "Steps are whole numbers up to 500",
);
assert(seconds > 0 && seconds <= 120, "A step lasts at most 120 seconds");
assert(delay >= 0 && delay <= 500, "The delay is at most 500 milliseconds");

const ANSWER = "Nothing to change.";
const TASK = "Look at the offset in the store";
const THINKS_MS = 1500;
/** Between the end of one and the start of the next. */
const PAUSE_MS = { save: 2500, run: 3000, job: 1000 };
const PATIENCE_MS = 90_000;
const secret = randomBytes(32).toString("hex");

/** Reads a file, then answers. Optionally queue calls at the model. */
async function busyModel() {
  const slots = modelSlots(Number(process.env.LOAD_MODEL_SLOTS ?? 0));
  const counts = { calls: 0, now: 0, most: 0, waiting: 0 };
  const line = (data) => `data: ${JSON.stringify(data)}\n\n`;
  const server = http.createServer(async (request, response) => {
    let raw = "";
    for await (const part of request) raw += part;
    if (response.destroyed) return;
    const controller = new AbortController();
    response.once("close", () => controller.abort());
    const admission = slots.acquire(controller.signal);
    counts.waiting = Math.max(counts.waiting, slots.waiting);
    const release = await admission;
    if (!release) return;
    if (response.destroyed) return release();
    counts.calls++;
    counts.most = Math.max(counts.most, ++counts.now);
    response.once("close", () => {
      counts.now--;
      release();
    });
    await wait(THINKS_MS);
    if (response.destroyed) return;
    const { messages, tools, stream } = JSON.parse(raw);
    const read = !tools || messages.some(({ role }) => role === "tool");
    const call = { name: "read_file", arguments: JSON.stringify({ path: "src/store.ts" }) };
    const delta = read
      ? { content: ANSWER }
      : { tool_calls: [{ index: 0, id: "call_1", function: call }] };
    const usage = { prompt_tokens: 900, completion_tokens: 40, total_tokens: 940 };
    response.writeHead(200, {
      "content-type": stream ? "text/event-stream" : "application/json",
    });
    if (!stream) return response.end(JSON.stringify({ choices: [{ message: delta }], usage }));
    response.write(line({ choices: [{ delta }] }) + line({ choices: [], usage }));
    response.end("data: [DONE]\n\n");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    counts,
    close: () => (server.closeAllConnections(), server.close()),
  };
}

/** The database, `ms` further away: half of it on the way there, half on the way back. */
async function further(url, ms) {
  const server = net.createServer((inbound) => {
    const outbound = net.connect(Number(url.port || 5432), "127.0.0.1");
    for (const [from, to] of [
      [inbound, outbound],
      [outbound, inbound],
    ]) {
      from.setNoDelay(true);
      from.on("data", (data) => setTimeout(() => to.writable && to.write(data), ms / 2));
      from.on("close", () => setTimeout(() => to.destroy(), ms / 2));
      from.on("error", () => to.destroy());
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  server.unref();
  const far = new URL(url);
  far.port = String(server.address().port);
  return far;
}

/** Sets a number in what the editor sent, which says of each object its keys and then its values. */
function setNumber(node, key, value) {
  if (!node || typeof node !== "object") return;
  const at = node.p?.k?.indexOf(key) ?? -1;
  if (at >= 0) node.p.v[at].s = value;
  else for (const child of Object.values(node)) setNumber(child, key, value);
}

const model = await busyModel();
let browser;
let client;
try {
  const url = await database("load");
  const site = await serve(8183, delay ? await further(url, delay) : url, {
    BETTER_AUTH_SECRET: secret,
    APERTURE_MODEL: "",
    APERTURE_TEST_MODEL_URL: model.url,
    NODE_OPTIONS: `--import ${new URL("model-stand-in.mjs", import.meta.url)}`,
    ...(process.env.APERTURE_DB_CONNECTIONS
      ? { APERTURE_DB_CONNECTIONS: process.env.APERTURE_DB_CONNECTIONS }
      : {}),
  });
  client = new pg.Pool({ connectionString: url.href, max: 4 });
  const rows = async (text, params) => (await client.query(text, params)).rows;
  const pays = (id) =>
    rows(
      "insert into user_settings(user_id,plan,grok_key,session_cap_cents) values ($1,'team','xai-not-a-real-key-0000',100000)",
      [id],
    );
  const works = (id, project) =>
    rows(
      "insert into project_autonomy_policies(user_id,project_id,mode) values ($1,$2,'autonomous') on conflict (user_id,project_id) do update set mode='autonomous'",
      [id, project],
    );

  // One person in a browser: what the editor sends to make a project, to save it and to ask.
  const account = await (async () => {
    const one = await client.connect();
    try {
      return (await createStagingAccounts(one))[0];
    } finally {
      one.release();
    }
  })();
  await pays(account.id);
  browser = await chromium.launch(testBrowserOptions());
  const page = await browser.newPage();
  const sent = [];
  page.on("request", (request) => {
    const body = request.postData();
    if (body) sent.push({ url: request.url(), headers: request.headers(), body });
  });
  await signIn(page, site.at, account);
  const project = await savedDemo(page);
  await page.goto(site.at + "/app", { waitUntil: "load" });
  await compose(page, TASK);
  await page.getByText(ANSWER).first().waitFor();
  await browser.close();
  browser = undefined;
  const find = (what, test) => {
    const found = sent.find(test);
    assert(found, `The editor did not send ${what}`);
    return found;
  };
  const save = find("a save", ({ body }) => body.includes('"baseRevision"'));
  const create = find(
    "a new project",
    ({ url: to, body }) => to.includes("_serverFn") && /"k":\["name"\]/.test(body),
  );
  const ask = find("a request", ({ url: to }) => to.endsWith("/api/agent"));
  const [{ files }] = await rows("select files from project_workspaces where project_id=$1", [
    project,
  ]);

  const send = (person, { url: to, headers }, body) =>
    fetch(to, {
      method: "POST",
      headers: {
        ...Object.fromEntries(
          Object.entries(headers).filter(([name]) => /^(x-.*|content-type|accept)$/.test(name)),
        ),
        origin: site.at,
        referer: `${site.at}/app`,
        cookie: person.cookie,
      },
      body: body.replaceAll(project, person.project),
      signal: AbortSignal.timeout(PATIENCE_MS),
    });

  const people = [];
  for (let i = 0; i < Math.max(...steps); i++) {
    const id = `load_${i}_${randomBytes(6).toString("hex")}`;
    const token = randomBytes(24).toString("hex");
    const signed = createHmac("sha256", secret).update(token).digest("base64");
    await rows(
      `insert into "user"("id","name","email","emailVerified") values ($1,'Load',$2,true)`,
      [id, `${id}@example.com`],
    );
    await rows(
      `insert into "session"("id","token","userId","expiresAt","createdAt","updatedAt") values ($1,$2,$3,now()+interval '1 day',now(),now())`,
      [`s_${id}`, token, id],
    );
    await pays(id);
    const cookie = `__Host-grok-auth.session_token=${encodeURIComponent(`${token}.${signed}`)}`;
    people.push({ id, cookie, revision: 1, project: "" });
  }
  for (let i = 0; i < people.length; i += 10)
    await Promise.all(
      people.slice(i, i + 10).map(async (person) => {
        const text = await (await send(person, create, create.body)).text();
        person.project = /prj_[0-9a-f-]{36}/.exec(text)?.[0];
        assert(person.project, `No project was made: ${text.slice(0, 200)}`);
        await works(person.id, person.project);
      }),
    );

  /** Each does one thing from start to end, and throws when it did not work. */
  const DO = {
    async save(person) {
      const body = JSON.parse(save.body);
      setNumber(body, "baseRevision", person.revision);
      const reply = await send(person, save, JSON.stringify(body));
      const text = await reply.text();
      const [, revision] = /"k":\["ok","revision"\],"v":\[\{"t":2,"s":2\},\{"t":0,"s":(\d+)/.exec(
        text,
      ) ?? [null, null];
      assert(reply.status === 200 && revision, `${reply.status} ${text.slice(0, 160)}`);
      person.revision = Number(revision);
    },
    async run(person) {
      const body = JSON.parse(ask.body);
      // The editor sends what changed since the last save. Everything is a request of its own.
      delete body.base;
      body.files = Object.entries(files).map(([path, content]) => ({ path, content }));
      const reply = await send(person, ask, JSON.stringify(body));
      const text = await reply.text();
      const error = /"type":"error"[^}]*/.exec(text)?.[0];
      assert(reply.status === 200 && !error && text.includes(ANSWER), `${reply.status} ${error}`);
    },
    async job(person) {
      const from = new Date();
      const [schedule] = await rows(
        "insert into project_schedules(id,user_id,project_id,instruction,every_minutes,next_run) values ($1,$2,$3,$4,15,now()) on conflict (id) do update set next_run=now() returning next_run::text as due",
        [`s_${person.id}`, person.id, person.project, TASK],
      );
      let job;
      while (Date.now() - from < PATIENCE_MS) {
        await wait(500);
        [job] = await rows(
          "select status, extract(epoch from (created_at - $2::timestamptz))*1000 as dispatch_ms, extract(epoch from (finished_at - created_at))*1000 as completion_ms from user_jobs where user_id=$1 and created_at>=$2 order by created_at desc limit 1",
          [person.id, schedule.due],
        );
        if (job && job.status !== "queued" && job.status !== "running") break;
      }
      assert.equal(job?.status ?? "never queued", "done");
      assert(job.completion_ms != null, "Completed job has no finish time");
      return [Number(job.dispatch_ms), Number(job.completion_ms)];
    },
  };

  const at = (list, share) =>
    Math.round(list[Math.min(list.length - 1, Math.floor(list.length * share))] ?? NaN);
  let failed = 0;
  for (const count of steps) {
    const times = Object.fromEntries([...only, "timer"].map((name) => [name, []]));
    // Report these separately so the timer and polling delays are visible.
    const phases = { "due-to-created": [], "created-to-finished": [] };
    const errors = new Map();
    const timed = async (name, work) => {
      const from = performance.now();
      try {
        const result = await work();
        if (name === "job") {
          phases["due-to-created"].push(result[0]);
          phases["created-to-finished"].push(result[1]);
        }
        times[name].push(performance.now() - from);
      } catch (error) {
        const line = `${name}: ${error.message.split("\n")[0]}`;
        errors.set(line, (errors.get(line) ?? 0) + 1);
      }
    };
    Object.assign(model.counts, { calls: 0, most: 0, waiting: 0 });
    const admissions = [];
    let accelerated = false,
      faster = 0;
    let working = true;
    // The timer of a site calls once a minute. Here it calls more often, to see what one holds.
    const timer = (async () => {
      while (working && only.includes("job")) {
        let queued = 0;
        await timed("timer", async () => {
          const reply = await fetch(`${site.at}/api/schedules`, {
            method: "POST",
            headers: { authorization: `Bearer ${SCHEDULE_SECRET}` },
            signal: AbortSignal.timeout(PATIENCE_MS),
          });
          assert.equal(reply.status, 200);
          const result = await reply.json();
          assert.equal(result.failed, 0);
          assert(Number.isSafeInteger(result.queued) && result.queued >= 0);
          queued = result.queued;
          admissions.push(queued);
        });
        accelerated = await pauseTimer({
          base: timerMs,
          queued,
          accelerated,
          active: () => model.counts.now,
          limit,
          sleep: wait,
        });
        if (accelerated) faster++;
      }
    })();
    const end = Date.now() + seconds * 1000;
    await Promise.all(
      people.slice(0, count).flatMap((person) =>
        only.map(async (name) => {
          await wait(Math.random() * 1500);
          while (Date.now() < end) {
            await timed(name, () => DO[name](person));
            await wait(PAUSE_MS[name]);
          }
        }),
      ),
    );
    working = false;
    await timer;
    const line = Object.entries({ ...times, ...phases })
      .filter(([, list]) => list.length)
      .map(([name, list]) => {
        list.sort((a, b) => a - b);
        return `${name} ${list.length}, p50/p95 ${at(list, 0.5)}/${at(list, 0.95)} ms`;
      });
    const wrong = [...errors.values()].reduce((sum, n) => sum + n, 0);
    failed += wrong;
    console.log(
      `${count} people: ${wrong} failed; ${line.join("; ")}; ${model.counts.most} model calls at once, ${model.counts.waiting} peak waiting`,
    );
    if (admissions.length)
      console.log(
        `Timer base ${timerMs} ms, ${faster} shortened pauses, newly queued per call: ${admissions.join(", ")}`,
      );
    for (const [text, n] of errors) console.log(`  ${n}× ${text}`);
  }
  assert.equal(failed, 0, "Something failed under load");
  console.log("Load steps passed.");
} finally {
  await browser?.close();
  await client?.end();
  model.close();
  await cleanUp();
  await admin.end();
}
