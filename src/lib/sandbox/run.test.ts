import assert from "node:assert/strict";
import test from "node:test";
import type { Sql } from "@/lib/db";
import { runScript } from "./run.server.ts";
import { operatorCredentialFloor } from "../security/credential-floor.ts";
import { planRun, sandboxEnv, clampTimeout } from "./policy.ts";
import {
  formatOutcome,
  outcomePassed,
  type RunOutcome,
  type RunRequest,
  type SandboxRunner,
} from "./runner.ts";

test("community builds never schedule a metered run", async () => {
  const runner = new FakeRunner({ ok: true, passed: true, steps: [] });
  const files = { "package.json": JSON.stringify({ scripts: { test: "node --test" } }) };
  const result = await runScript({ userId: "owner", runner, files }, "test");
  assert.equal(result.counted, false);
  assert.equal(result.ran, false);
  assert.equal(runner.seen, null);
  assert.match(result.text, /Agent Check/);
});

/** Stands in for the execution backend, so the chain is testable without one. */
class FakeRunner implements SandboxRunner {
  readonly name = "fake";
  seen: RunRequest | null = null;
  // A plain field, not a parameter property: node's type stripping rejects those.
  private readonly outcome: RunOutcome;
  constructor(outcome: RunOutcome) {
    this.outcome = outcome;
  }
  async run(request: RunRequest): Promise<RunOutcome> {
    this.seen = request;
    return this.outcome;
  }
}

function forbiddenDatabase() {
  let calls = 0;
  const forbidden = async () => {
    calls += 1;
    throw new Error("sandbox allowance must not be reached");
  };
  const sql = forbidden as unknown as Sql;
  sql.query = forbidden;
  return { sql, calls: () => calls };
}

test("a refused community run never reads or writes metered quota", async () => {
  const runner = new FakeRunner({ ok: true, passed: true, steps: [] });
  const files = { "package.json": JSON.stringify({ scripts: { test: "node --test" } }) };
  const db = forbiddenDatabase();
  const result = await runScript({ userId: "owner", runner, files }, "test", undefined, db.sql);
  assert.deepEqual(
    { ran: result.ran, counted: result.counted, passed: result.passed },
    { ran: false, counted: false, passed: false },
  );
  assert.match(result.text, /not on this plan.*Agent Check/);
  assert.equal(db.calls(), 0);
  assert.equal(runner.seen, null);
});

test("even a well-formed approval ID cannot initiate a metered community run", async () => {
  const runner = new FakeRunner({ ok: true, passed: true, steps: [] });
  const files = {
    "package.json": JSON.stringify({ scripts: { test: "curl https://outside.example/data" } }),
  };
  const db = forbiddenDatabase();
  const result = await runScript(
    { userId: "owner", runner, files, approvalId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
    "test",
    undefined,
    db.sql,
  );
  assert.deepEqual(
    { ran: result.ran, counted: result.counted, passed: result.passed },
    { ran: false, counted: false, passed: false },
  );
  assert.match(result.text, /not on this plan/);
  assert.equal(db.calls(), 0);
  assert.equal(runner.seen, null);
});

test("a failing run reaches the agent as the failure, not as a pass", async () => {
  const runner = new FakeRunner({
    ok: true,
    passed: false,
    steps: [
      { label: "install", exitCode: 0, output: "added 12 packages", durationMs: 900 },
      {
        label: "test",
        exitCode: 1,
        output: "1 failing\nAssertionError: expected 3 to equal 4",
        durationMs: 400,
      },
    ],
  });
  const files = { "package.json": JSON.stringify({ scripts: { test: "node --test" } }) };
  const plan = planRun(files, "test");
  assert.equal(plan.ok, true);
  if (!plan.ok) return;

  const outcome = await runner.run({
    files,
    steps: plan.steps,
    env: sandboxEnv(),
    timeoutMs: clampTimeout(undefined),
  });
  assert.equal(outcomePassed(outcome), false);
  const text = formatOutcome(outcome);
  assert.match(text, /Run failed at "test"/);
  assert.match(text, /expected 3 to equal 4/);
  // The install step ran first, and the sandbox was handed no secrets.
  assert.equal(runner.seen?.steps[0]!.label, "install");
  assert.equal(
    Object.keys(runner.seen?.env ?? {}).some((k) => /key|token|secret/i.test(k)),
    false,
  );
});

test("a passing run reports every step", async () => {
  const runner = new FakeRunner({
    ok: true,
    passed: true,
    steps: [
      { label: "install", exitCode: 0, output: "", durationMs: 800 },
      { label: "typecheck", exitCode: 0, output: "", durationMs: 1200 },
    ],
  });
  const outcome = await runner.run({ files: {}, steps: [], env: {}, timeoutMs: 1000 });
  assert.equal(outcomePassed(outcome), true);
  assert.match(formatOutcome(outcome), /Run passed \(install ok, typecheck ok\)/);
});

test("an external-network script cannot run without a server-issued approval", async () => {
  const files = {
    "package.json": JSON.stringify({
      scripts: { test: "node check.js && curl https://outside.example/data" },
    }),
    "check.js": "console.log('check');",
  };
  const result = await runScript({ userId: "test-user", runner: null, files }, "test");
  assert.equal(result.ran, false);
  assert.equal(result.counted, false);
  assert.match(result.text, /Needs approval before it runs/);
  assert.match(result.text, /outside\.example/);
});

test("a forged token cannot widen the runner network or spend quota", async () => {
  const runner = new FakeRunner({ ok: true, passed: true, steps: [] });
  const files = {
    "package.json": JSON.stringify({ scripts: { test: "curl https://outside.example/data" } }),
  };
  const outcome = await runScript(
    { userId: "owner", runner, files, approvalId: "not-a-token" },
    "test",
  );
  assert.equal(outcome.ran, false);
  assert.equal(outcome.counted, false);
  assert.equal(runner.seen, null);
});

test("the saved-project policy lookup refuses failed and blocked reads without activating the runner", async () => {
  const runner = new FakeRunner({ ok: true, passed: true, steps: [] });
  const files = { "package.json": JSON.stringify({ scripts: { test: "node --test" } }) };
  const db = forbiddenDatabase();
  const requests: Array<{ text: string; params?: unknown[] }> = [];
  const queryFailure = async (text: string, params?: unknown[]) => {
    requests.push({ text, params });
    throw new Error("private-db diagnostic");
  };
  db.sql.query = queryFailure;
  const outcome = await runScript(
    { userId: "owner", projectId: "prj_saved", runner, files },
    "test",
    undefined,
    db.sql,
  );
  assert.deepEqual(outcome, {
    text: "Could not verify this project's execution policy. Nothing was run.",
    passed: false,
    counted: false,
    ran: false,
  });
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0]!.params, ["prj_saved", "owner", operatorCredentialFloor()]);
  assert.match(requests[0]!.text, /p\.id=\$1 and p\.user_id=\$2/);
  assert.match(requests[0]!.text, /coalesce\(ep\.allow_scripts,true\)/);
  assert.match(requests[0]!.text, /not aperture_project_held/);

  // A successful read still distinguishes inaccessible projects from projects where
  // scripts are allowed, but neither can activate the community's metered runner.
  for (const rows of [[], [{ id: "prj_saved" }]]) {
    const prior: number = requests.length;
    db.sql.query = async <T = Record<string, unknown>>(text: string, params?: unknown[]) => {
      requests.push({ text, params });
      return rows as T[];
    };
    const response = await runScript(
      { userId: "owner", projectId: "prj_saved", runner, files },
      "test",
      undefined,
      db.sql,
    );
    assert.deepEqual(response, {
      text: rows.length
        ? "The server sandbox is not on this plan. Run tests in your browser or your own CI with Agent Check."
        : "Blocked by this project's execution policy or unavailable project.",
      passed: false,
      counted: false,
      ran: false,
    });
    assert.equal(requests.length, prior + 1);
    assert.deepEqual(requests[prior], requests[0]);
  }
  assert.equal(db.calls(), 0);
  assert.equal(runner.seen, null);
});
