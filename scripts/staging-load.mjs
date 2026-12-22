/**
 * Steps up the number of people using a staging site and stops at the first step
 * that goes wrong: see docs/staging.md. Read-only apart from two test accounts.
 *
 *   APERTURE_STAGING_STEPS   people at each step (default 10,25,50,100)
 *   APERTURE_STAGING_SECONDS seconds per step (default 20, at most 120)
 */
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import {
  createStagingAccounts,
  stagingConfiguration,
  stagingReady,
  withStagingDatabase,
} from "./staging-target.mjs";

const MAX_REQUESTS = 20_000;
const MAX_ERRORS = 0.01;
const MAX_P95 = 3000;

const config = stagingConfiguration(process.env);
const steps = (process.env.APERTURE_STAGING_STEPS ?? "10,25,50,100").split(",").map(Number);
const seconds = Number(process.env.APERTURE_STAGING_SECONDS ?? 20);
assert(
  steps.length && steps.every((n) => Number.isInteger(n) && n > 0 && n <= 200),
  "Steps are whole numbers up to 200",
);
assert(seconds > 0 && seconds <= 120, "A step lasts at most 120 seconds");
await stagingReady(config);

const cookies = await withStagingDatabase(config, async (client) => {
  const signedIn = [];
  for (const { email, password } of await createStagingAccounts(client)) {
    const reply = await fetch(`${config.base}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { ...config.headers, "content-type": "application/json", origin: config.base },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(reply.status, 200, "Could not sign in: is this the site's own database?");
    signedIn.push({
      email,
      cookie: reply.headers
        .getSetCookie()
        .map((line) => line.split(";")[0])
        .join("; "),
    });
  }
  return signedIn;
});

/** One visit: the editor page, whose session it is, and a database check. */
const VISIT = {
  page: async (get) => (await get("/app")).status === 200,
  session: async (get, person) =>
    (await (await get("/api/auth/get-session")).json())?.user?.email === person.email,
  database: async (get, _person, note) => {
    const body = await (await get("/api/health")).json();
    note(body.database.ms);
    return body.ok;
  },
};

const at = (sorted, share) =>
  sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))];
let requests = 0;
let failed = false;
for (const people of steps) {
  const times = { page: [], session: [], database: [] };
  const inside = [];
  let errors = 0;
  const end = Date.now() + seconds * 1000;
  await Promise.all(
    Array.from({ length: people }, async (_, i) => {
      const person = cookies[i % cookies.length];
      await wait(Math.random() * 1000);
      while (Date.now() < end && requests < MAX_REQUESTS) {
        for (const [name, visit] of Object.entries(VISIT)) {
          requests++;
          const from = performance.now();
          const get = (path) =>
            fetch(config.base + path, {
              headers: { ...config.headers, cookie: person.cookie },
              redirect: "manual",
              signal: AbortSignal.timeout(15_000),
            });
          const ok = await visit(get, person, (ms) => inside.push(ms)).catch(() => false);
          if (ok) times[name].push(performance.now() - from);
          else errors++;
        }
        await wait(500 + Math.random() * 1000);
      }
    }),
  );
  const done = Object.values(times).flat().length;
  assert(done + errors > 0, "The request limit was reached before this step");
  const p95 = {};
  const line = Object.entries(times).map(([name, list]) => {
    list.sort((a, b) => a - b);
    p95[name] = at(list, 0.95) ?? Infinity;
    return `${name} ${Math.round(at(list, 0.5) ?? NaN)}/${Math.round(p95[name])}ms`;
  });
  inside.sort((a, b) => a - b);
  console.log(
    `${people} people: ${done} ok, ${errors} failed; p50/p95 ${line.join(", ")}; database alone ${at(inside, 0.5)}/${at(inside, 0.95)}ms`,
  );
  if (errors / (done + errors) > MAX_ERRORS || Object.values(p95).some((ms) => ms > MAX_P95)) {
    failed = true;
    console.error(
      `Stopped at ${people} people: over ${MAX_ERRORS * 100}% failed or p95 over ${MAX_P95}ms.`,
    );
    break;
  }
}
if (failed) process.exitCode = 1;
else console.log("Load steps passed.");
