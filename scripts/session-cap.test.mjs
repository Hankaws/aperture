/**
 * What counts toward an account's session cap: every run the provider was paid
 * for, also one that failed or was stopped. The app's own server code runs the
 * jobs and the Composer sends on an in-memory database; only the provider is a
 * stand-in, and nothing goes over a network. Vite loads the modules, since they
 * use the `@/` alias.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { figuresLine } from "../src/lib/agent/figures-text.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const cacheDir = mkdtempSync(join(tmpdir(), "session-cap-"));
const realFetch = globalThis.fetch;
const databaseUrl = process.env.DATABASE_URL;
const USER = "account-1";

let vite;
let sql;
/** The app's modules this test calls. */
const app = {};
/** What the provider does with each call, in order. */
let plan = [];
/** Resolves with the provider's next call once it has begun to answer. */
let onCall = () => {};
let calls = [];

const data = (value) => new TextEncoder().encode(`data: ${JSON.stringify(value)}\n\n`);
const line = (delta) => data({ choices: [{ delta }] });
const usage = data({ choices: [], usage: { prompt_tokens: 900, completion_tokens: 40 } });
const over = new TextEncoder().encode("data: [DONE]\n\n");

const refuses = () =>
  Response.json({ error: { message: "Incorrect API key provided" } }, { status: 401 });
const answers = () =>
  new Response(new Blob([line({ content: "Done." }), usage, over]), {
    headers: { "content-type": "text/event-stream" },
  });
/** Begins to answer, then the connection breaks. */
const breaks = () =>
  new Response(
    new ReadableStream({
      start: (c) => c.enqueue(line({ content: "Working" })),
      pull: (c) => c.error(new TypeError("terminated")),
    }),
  );
/** Works until the caller hangs up, or finishes by itself a little later. */
const works = (signal) =>
  new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(line({ content: "Working" }));
        const timer = setTimeout(() => {
          c.enqueue(over);
          c.close();
        }, 500);
        signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          c.error(signal.reason);
        });
      },
    }),
  );

async function provider(url, init) {
  assert.equal(new URL(url).origin, "https://api.x.ai", `unexpected call to ${url}`);
  const next = plan.shift();
  assert.ok(next, "the test did not expect this call");
  calls.push(init.signal);
  setTimeout(() => onCall(), 20);
  return next(init.signal);
}
/** Resolves once the provider works on `n` calls. */
const working = (n = 1) =>
  new Promise((resolve) => {
    onCall = () => calls.length >= n && resolve();
  });

before(async () => {
  delete process.env.DATABASE_URL;
  globalThis.fetch = provider;
  vite = await createServer({
    configFile: false,
    root: ROOT,
    cacheDir,
    logLevel: "error",
    appType: "custom",
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: { "@": join(ROOT, "src") } },
    plugins: [
      {
        name: "signed-in",
        load(id) {
          if (id.endsWith("/src/lib/auth/isolation.server.ts"))
            return "export const assertSameSiteRequest = () => {};";
          if (id.endsWith("/src/lib/agent/public-demo.server.ts"))
            return `export const requestIsPublicDemo = () => false;
              export const answerMode = async () => "model";
              export const agentCaller = async () => ({ userId: "${USER}", signedOut: null });`;
        },
      },
    ],
  });
  for (const path of [
    "lib/db",
    "lib/security/secrets.server",
    "lib/security/at-rest",
    "lib/jobs/runner.server",
  ])
    Object.assign(app, await vite.ssrLoadModule(`/src/${path}.ts`));
  app.route = (await vite.ssrLoadModule("/src/routes/api/agent.ts")).Route;
  sql = await app.getSql();
  // Nothing runs for an account that is gone.
  await sql`
    insert into "user" ("id", "name", "email", "emailVerified")
    values (${USER}, 'Owner', 'owner@example.test', true)
  `;
});

after(async () => {
  await vite?.close();
  globalThis.fetch = realFetch;
  if (databaseUrl !== undefined) process.env.DATABASE_URL = databaseUrl;
  rmSync(cacheDir, { recursive: true, force: true });
});

beforeEach(async () => {
  plan = [];
  calls = [];
  onCall = () => {};
  await sql`delete from user_jobs`;
  await sql`delete from user_settings`;
  await sql`
    insert into user_settings (user_id, plan, usage_month, model_source, tab_day, grok_key)
    values (${USER}, 'hobby', '2026-12', 'hosted', '2026-12-23', ${app.encryptSecret("test-key")})
  `;
});

const ask = {
  mode: "composer",
  phase: "skip",
  instruction: "Rename the greeting.",
  files: [
    { path: "a.ts", content: "export const a = 1;\n" },
    { path: "b.ts", content: "export const b = 1;\n" },
  ],
  history: [],
};

async function job(input = {}, agentId = null) {
  const id = crypto.randomUUID();
  const payload = app.sealText(JSON.stringify({ ...ask, ...input }));
  await sql`
    insert into user_jobs (id, user_id, kind, instruction, status, payload, agent_id)
    values (${id}, ${USER}, 'composer', 'x', 'queued', ${payload}, ${agentId})
  `;
  return { id, ended: app.runJob(id, USER) };
}
const statusOf = async (id) => (await sql`select status from user_jobs where id = ${id}`)[0].status;

/** One Composer send, read to its end. */
async function send(input = {}, signal) {
  const request = new Request("http://localhost/api/agent", {
    method: "POST",
    body: JSON.stringify({ ...ask, ...input }),
    signal,
  });
  const response = await app.route.options.server.handlers.POST({ request });
  assert.equal(response.status, 200);
  return response.text();
}
const crew = {
  workers: [
    { files: ["a.ts"], steps: [] },
    { files: ["b.ts"], steps: [] },
  ],
};

/** Runs counted in this session, and whether they cost anything. */
async function counted() {
  const [row] = await sql`
    select session_turns, session_cents from user_settings where user_id = ${USER}
  `;
  assert.equal(row.session_cents > 0, row.session_turns > 0);
  return row.session_turns;
}

test("a background job counts when it finishes, fails partway or is stopped", async () => {
  plan = [answers];
  const finished = await job();
  await finished.ended;
  assert.equal(await statusOf(finished.id), "done");
  assert.equal(await counted(), 1);

  plan = [breaks];
  const failed = await job();
  await failed.ended;
  assert.equal(await statusOf(failed.id), "failed");
  assert.equal(await counted(), 2);

  plan = [works];
  const stopped = await job();
  await working(2 + 1);
  app.abortJob(stopped.id);
  await stopped.ended;
  assert.equal(await counted(), 3);
});

test("a background job keeps what it used, also when it fails partway or is stopped", async () => {
  const used = async ({ id, ended }) => {
    await ended;
    const [{ figures }] = await sql`select figures from user_jobs where id = ${id}`;
    return figuresLine({ models: figures.models });
  };
  plan = [answers];
  assert.equal(await used(await job()), "grok-4.5 · 940 tokens · under $0.01");
  plan = [breaks];
  assert.equal(await used(await job()), "grok-4.5 · tokens and cost not reported");
  plan = [refuses];
  assert.equal(await used(await job()), "grok-4.5 · no tokens used");
  plan = [works];
  const stopped = await job();
  await working(4);
  app.abortJob(stopped.id);
  assert.equal(await used(stopped), "grok-4.5 · tokens and cost not reported");
});

test("stopping a background job ends the call to the model", async () => {
  plan = [works];
  const { id, ended } = await job();
  await working();
  app.abortJob(id);
  await ended;
  assert.equal(calls[0].aborted, true);
});

test("a Composer send counts when it finishes, fails partway or is stopped", async () => {
  plan = [answers];
  await send();
  assert.equal(await counted(), 1);

  plan = [breaks];
  assert.match(await send(), /"type":"error"/);
  assert.equal(await counted(), 2);

  plan = [works];
  const stop = new AbortController();
  const ended = send({}, stop.signal);
  await working(3);
  stop.abort();
  await ended;
  assert.equal(await counted(), 3);
});

test("each worker of a stopped or failed crew counts", async () => {
  plan = [works, works];
  const stop = new AbortController();
  const ended = send(crew, stop.signal);
  await working(2);
  stop.abort();
  await ended;
  assert.equal(await counted(), 2);

  plan = [breaks, breaks];
  await send(crew);
  assert.equal(await counted(), 4);
});

test("a stopped built-in agent counts", async () => {
  plan = [works];
  const { id, ended } = await job({}, "builtin:claude-code");
  await working();
  app.abortJob(id);
  await ended;
  assert.equal(await counted(), 1);
});

test("a call the provider refuses costs nothing", async () => {
  plan = [refuses];
  const { id, ended } = await job();
  await ended;
  assert.equal(await statusOf(id), "failed");
  plan = [refuses];
  await send();
  plan = [refuses, refuses];
  await send(crew);
  assert.equal(await counted(), 0);
});

test("stopped runs reach the cap, and the next run is not started", async () => {
  await sql`update user_settings set session_cap_cents = 20 where user_id = ${USER}`;
  let started = 0;
  for (; started < 5; started += 1) {
    plan = [works];
    const { id, ended } = await job();
    const first = await Promise.race([working(started + 1).then(() => "working"), ended]);
    if (first !== "working") break;
    app.abortJob(id);
    await ended;
  }
  assert.ok(started > 0 && started < 5, `${started} stopped runs were let through`);
});
