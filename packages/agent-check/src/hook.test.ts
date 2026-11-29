import assert from "node:assert/strict";
import { test } from "node:test";
import {
  alreadyTriedOnce,
  cursorAllowsFollowup,
  hookOutput,
  parseHookInput,
} from "./hook.ts";
import type { Result } from "./main.ts";

const red: Result = {
  rows: [
    {
      id: "imports",
      label: "Imports resolve",
      status: "fail",
      detail: 'imports "./prices" at line 1, which does not exist in the project',
      path: "src/cart.ts",
    },
  ],
  meta: { changed: 1, deleted: 0, notChecked: [] },
  verdict: "red",
  exitCode: 1,
  text: 'Aperture Agent Check: 1 check red on 1 changed file. Do not merge this as it is.\n\n✗ Imports resolve: imports "./prices" at line 1, which does not exist in the project',
};

const clear: Result = {
  rows: [],
  meta: { changed: 1, deleted: 0, notChecked: [] },
  verdict: "clear",
  exitCode: 0,
  text: "Aperture Agent Check: Nothing red on 1 changed file.",
};

test("stdin that is empty or not JSON is treated as no hook payload", () => {
  assert.deepEqual(parseHookInput(""), {});
  assert.deepEqual(parseHookInput("  \n"), {});
  assert.deepEqual(parseHookInput("not json"), {});
  assert.deepEqual(parseHookInput("[1]"), {});
  assert.equal(parseHookInput('{"stop_hook_active": true}').stop_hook_active, true);
});

test("alreadyTriedOnce is true after a Cursor follow-up or a stop_hook_active turn", () => {
  assert.equal(alreadyTriedOnce({}), false);
  assert.equal(alreadyTriedOnce({ loop_count: 0, stop_hook_active: false }), false);
  assert.equal(alreadyTriedOnce({ loop_count: 1 }), true);
  assert.equal(alreadyTriedOnce({ loopCount: 2 }), true);
  assert.equal(alreadyTriedOnce({ stop_hook_active: true }), true);
  assert.equal(alreadyTriedOnce({ stopHookActive: true }), true);
});

test("Cursor only follows up when the turn completed", () => {
  assert.equal(cursorAllowsFollowup({}), true);
  assert.equal(cursorAllowsFollowup({ status: "completed" }), true);
  assert.equal(cursorAllowsFollowup({ status: "aborted" }), false);
  assert.equal(cursorAllowsFollowup({ status: "error" }), false);
});

test("a red check: Claude exits 2 with the findings on stderr", () => {
  const out = hookOutput("claude", red);
  assert.equal(out.exitCode, 2);
  assert.equal(out.stdout, "");
  assert.match(out.stderr, /Fix every red check before you finish/);
  assert.match(out.stderr, /Imports resolve/);
});

test("a red check: Cursor writes followup_message JSON and exits 0", () => {
  const out = hookOutput("cursor", red, { status: "completed", loop_count: 0 });
  assert.equal(out.exitCode, 0);
  const body = JSON.parse(out.stdout) as { followup_message: string };
  assert.match(body.followup_message, /Fix every red check/);
  assert.equal(out.stderr, "");
});

test("a red check: Codex and Copilot write decision block JSON and exit 0", () => {
  for (const adapter of ["codex", "copilot"] as const) {
    const out = hookOutput(adapter, red);
    assert.equal(out.exitCode, 0, adapter);
    const body = JSON.parse(out.stdout) as { decision: string; reason: string };
    assert.equal(body.decision, "block", adapter);
    assert.match(body.reason, /Do not merge this as it is/, adapter);
  }
});

test("a clear check, a second attempt, or an aborted Cursor turn does not send the agent back", () => {
  for (const out of [
    hookOutput("claude", clear),
    hookOutput("cursor", red, { status: "completed", loop_count: 1 }),
    hookOutput("codex", red, { stop_hook_active: true }),
    hookOutput("copilot", red, { stopHookActive: true }),
    hookOutput("cursor", red, { status: "aborted", loop_count: 0 }),
    hookOutput("claude", { ...red, exitCode: 0, verdict: "red" }),
  ]) {
    assert.equal(out.exitCode, 0);
    assert.equal(out.stdout, "");
    assert.equal(out.stderr, "");
  }
});
