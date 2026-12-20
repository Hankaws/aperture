import assert from "node:assert/strict";
import test from "node:test";
import {
  canStartBackgroundRun,
  decideAgentAction,
  normalizeAutonomyMode,
} from "./autonomy.ts";

test("unknown or missing modes fail safely to supervised", () => {
  assert.equal(normalizeAutonomyMode(undefined), "supervised");
  assert.equal(normalizeAutonomyMode("root"), "supervised");
});

test("manual mode blocks background execution", () => {
  assert.equal(canStartBackgroundRun("manual"), false);
  assert.equal(decideAgentAction("manual", "edit_files"), "allow");
});

test("supervised and autonomous modes permit background coding runs", () => {
  assert.equal(canStartBackgroundRun("supervised"), true);
  assert.equal(canStartBackgroundRun("autonomous"), true);
});

test("high-risk capabilities always require explicit approval", () => {
  for (const mode of ["manual", "supervised", "autonomous"]) {
    for (const action of [
      "external_network",
      "mcp_write",
      "read_secrets",
      "deploy",
      "delete_data",
    ] as const) {
      assert.equal(decideAgentAction(mode, action), "require_approval");
    }
  }
});

test("autonomous mode allows routine local work without weakening external boundaries", () => {
  assert.equal(decideAgentAction("autonomous", "edit_files"), "allow");
  assert.equal(decideAgentAction("autonomous", "run_local_checks"), "allow");
  assert.equal(decideAgentAction("autonomous", "external_network"), "require_approval");
});
