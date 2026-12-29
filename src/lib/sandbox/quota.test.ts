import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import {
  checkAllowance,
  consumeSandboxRun,
  loadSandboxQuota,
  quotaFromRow,
  type Query,
} from "./quota.ts";

const dir = new URL("../../../migrations/", import.meta.url);
const migrations = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort();

async function open() {
  const pg = new PGlite();
  for (const file of migrations) {
    await pg.exec(readFileSync(new URL(file, dir), "utf8"));
  }
  const query: Query = async (text, params) =>
    (await pg.query<Record<string, unknown>>(text, params)).rows;
  return { pg, query };
}

test("quotaFromRow uses a single seat until a Team account belongs to an org", () => {
  const solo = quotaFromRow(
    "team",
    { sandbox_runs_used: 10, sandbox_run_period: "2026-11" },
    "2026-11",
  );
  assert.deepEqual(solo, { cap: 200, used: 10, period: "2026-11", orgId: null, seats: 1 });
  const pooled = quotaFromRow(
    "team",
    {
      sandbox_runs_used: 10,
      sandbox_run_period: "2026-11",
      billing_org_id: "org_1",
      billing_org_seats: 3,
      billing_org_sandbox_runs_used: 40,
      billing_org_sandbox_run_period: "2026-11",
    },
    "2026-11",
  );
  assert.deepEqual(pooled, { cap: 600, used: 40, period: "2026-11", orgId: "org_1", seats: 3 });
  const pro = quotaFromRow(
    "pro",
    {
      sandbox_runs_used: 5,
      sandbox_run_period: "2026-11",
      billing_org_id: "org_1",
      billing_org_seats: 3,
    },
    "2026-11",
  );
  assert.equal(pro.cap, 70);
  assert.equal(pro.orgId, null);
});

test("two Team members share one org counter of 200 times seats", async () => {
  const { query } = await open();
  await query(`insert into billing_orgs (id, seats) values ('org_t', 3)`, []);
  await query(
    `insert into user_settings (user_id, plan, billing_org_id) values ('alice', 'team', 'org_t'), ('bob', 'team', 'org_t')`,
    [],
  );
  const period = "2026-11";
  const alice = await loadSandboxQuota(query, "alice", "team", period);
  assert.equal(alice.cap, 600);
  assert.equal(alice.orgId, "org_t");
  for (let i = 0; i < 600; i++) {
    const quota = await loadSandboxQuota(query, i % 2 === 0 ? "alice" : "bob", "team", period);
    const gate = checkAllowance("team", quota.used, quota.period, period, quota.seats);
    assert.equal(gate.ok, true, `run ${i + 1} should be allowed`);
    assert.equal(
      await consumeSandboxRun(query, i % 2 === 0 ? "alice" : "bob", quota, period),
      true,
    );
  }
  const spent = await loadSandboxQuota(query, "bob", "team", period);
  assert.equal(spent.used, 600);
  assert.equal(checkAllowance("team", spent.used, spent.period, period, spent.seats).ok, false);
  assert.equal(await consumeSandboxRun(query, "alice", spent, period), false);
  assert.equal(await consumeSandboxRun(query, "bob", spent, period), false);
});

test("a new month resets the org pool, not each member separately", async () => {
  const { query } = await open();
  await query(
    `insert into billing_orgs (id, seats, sandbox_runs_used, sandbox_run_period) values ('org_m', 2, 400, '2026-10')`,
    [],
  );
  await query(
    `insert into user_settings (user_id, plan, billing_org_id) values ('cara', 'team', 'org_m')`,
    [],
  );
  const fresh = await loadSandboxQuota(query, "cara", "team", "2026-11");
  assert.equal(fresh.used, 0);
  assert.equal(fresh.cap, 400);
  assert.equal(await consumeSandboxRun(query, "cara", fresh, "2026-11"), true);
  const after = await loadSandboxQuota(query, "cara", "team", "2026-11");
  assert.equal(after.used, 1);
});

test("concurrent org increments never pass the cap", async () => {
  const { query } = await open();
  await query(`insert into billing_orgs (id, seats) values ('org_c', 1)`, []);
  await query(
    `insert into user_settings (user_id, plan, billing_org_id) values ('dan', 'team', 'org_c')`,
    [],
  );
  const period = "2026-11";
  const quota = await loadSandboxQuota(query, "dan", "team", period);
  assert.equal(quota.cap, 200);
  const started = await Promise.all(
    Array.from({ length: 250 }, () => consumeSandboxRun(query, "dan", quota, period)),
  );
  assert.equal(started.filter(Boolean).length, 200);
  const end = await loadSandboxQuota(query, "dan", "team", period);
  assert.equal(end.used, 200);
});

test("a Team account that has not made its team yet has the runs of the seats it pays for", async () => {
  const { query } = await open();
  await query(
    `insert into user_settings (user_id, plan, billing_seats) values ('fay', 'team', 2), ('gus', 'pro', 2)`,
    [],
  );
  assert.equal((await loadSandboxQuota(query, "fay", "team", "2026-11")).cap, 400);
  // Pro is one number for the account, whatever else is stored.
  assert.equal((await loadSandboxQuota(query, "gus", "pro", "2026-11")).cap, 70);
});

test("a Team account with no org is one seat on its own counter", async () => {
  const { query } = await open();
  await query(`insert into user_settings (user_id, plan) values ('erin', 'team')`, []);
  const period = "2026-11";
  const quota = await loadSandboxQuota(query, "erin", "team", period);
  assert.equal(quota.cap, 200);
  assert.equal(quota.orgId, null);
  for (let i = 0; i < 200; i++) {
    const next = await loadSandboxQuota(query, "erin", "team", period);
    assert.equal(await consumeSandboxRun(query, "erin", next, period), true);
  }
  const spent = await loadSandboxQuota(query, "erin", "team", period);
  assert.equal(spent.used, 200);
  assert.equal(await consumeSandboxRun(query, "erin", spent, period), false);
});
