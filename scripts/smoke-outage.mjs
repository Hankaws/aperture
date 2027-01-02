/**
 * What the built site answers when it must not work: published without its database
 * (src/lib/database-source.ts), and closed for a repair (src/lib/site-closed.ts). One is written
 * into the build and the other runs before every page, so no unit test sees either.
 * Run after npm run build. Serves the build itself, on loopback.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import {
  fixtureAccounts,
  localPort,
  previewAnnounced,
  previewEnvironment,
  stop,
  waitFor,
} from "./smoke-projects.mjs";

const PAGE = { headers: { accept: "text/html" } };
const CLOSED = /Aperture is closed for a repair/;

const post = (body) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

async function serving(settings, look) {
  const port = await localPort();
  const base = `http://127.0.0.1:${port}`;
  const accounts = fixtureAccounts();
  const server = spawn(
    "npm",
    ["run", "preview", "--", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    {
      env: { ...previewEnvironment(port, tmpdir(), accounts), ...settings },
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    },
  );
  let log = "";
  for (const stream of [server.stdout, server.stderr])
    stream.on("data", (chunk) => (log = (log + chunk).slice(-4000)));
  const ask = async (path, init = {}) => {
    const response = await fetch(base + path, { ...init, signal: AbortSignal.timeout(20_000) });
    return { status: response.status, text: await response.text() };
  };
  try {
    await waitFor("The build did not come up. Run npm run build first.", async () =>
      assert(server.exitCode === null && previewAnnounced(log, port)),
    );
    await look(ask, accounts[0]);
  } catch (error) {
    console.error(log);
    throw error;
  } finally {
    await stop(server);
  }
}

async function withoutDatabase(ask, { email, password }) {
  const health = await ask("/api/health");
  assert.equal(health.status, 503);
  const { ok, database, problems } = JSON.parse(health.text);
  assert.deepEqual([ok, database.source, database.reachable], [false, "missing", false]);
  assert.match(problems[0], /started this site without its database/);
  // It must not make itself an empty database and let people in there.
  const signIn = await ask("/api/auth/sign-in/email", post({ email, password }));
  assert.equal(signIn.status, 503, signIn.text);
  assert.equal((await ask("/", PAGE)).status, 200, "the pages that need no database still open");
  console.log("✓ published without its database: it says so, and lets nobody in");
}

async function closed(ask, { email, password }) {
  for (const path of ["/", "/app", "/login", "/no/such/page"]) {
    const page = await ask(path, PAGE);
    assert.equal(page.status, 200, path);
    assert.match(page.text, CLOSED, path);
  }
  const health = await ask("/api/health");
  assert.equal(health.status, 503);
  assert.equal(JSON.parse(health.text).ok, false);
  for (const [path, init] of [
    ["/api/auth/get-session"],
    ["/api/auth/sign-in/email", post({ email, password })],
    ["/api/agent", post({})],
    ["/_serverFn/any", post({})],
  ]) {
    const answer = await ask(path, init);
    assert.equal(answer.status, 503, path);
    assert.match(answer.text, CLOSED, path);
  }
  console.log("✓ closed for a repair: every page says so, and nothing else answers");
}

// GROK_PROJECT_ID is what the host sets on a published site, and never in a preview.
await Promise.all([
  serving(
    { GROK_PROJECT_ID: "outage-smoke", APERTURE_DEPLOYMENT_MODE: "self-hosted" },
    withoutDatabase,
  ),
  serving({ APERTURE_CLOSED: "1" }, closed),
]);
