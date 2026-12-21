import assert from "node:assert/strict";
import test from "node:test";
import {
  allowsOpaqueAgent,
  DEFAULT_PROJECT_EXECUTION_POLICY,
  normalizeExecutionPolicy,
} from "./execution-policy.ts";

// Defaults preserve existing behavior until a project owner saves an explicit override.
test("a project without an override preserves existing capability defaults", () => {
  assert.deepEqual(normalizeExecutionPolicy(null), DEFAULT_PROJECT_EXECUTION_POLICY);
});

// A saved project override may deny one capability without affecting the others.
test("persisted capability flags are normalized independently", () => {
  assert.deepEqual(
    normalizeExecutionPolicy({
      allowScripts: false,
      allowExternalNetwork: true,
      allowMcp: false,
      allowBackgroundJobs: true,
    }),
    {
      allowScripts: false,
      allowExternalNetwork: true,
      allowMcp: false,
      allowBackgroundJobs: true,
    },
  );
});

test("malformed persisted values fail closed rather than enabling a capability", () => {
  assert.deepEqual(
    normalizeExecutionPolicy({ allowScripts: true, allowExternalNetwork: "yes" }),
    {
      allowScripts: true,
      allowExternalNetwork: false,
      allowMcp: false,
      allowBackgroundJobs: false,
    },
  );
});

test("opaque external agents require script, network and MCP capabilities", () => {
  assert.equal(allowsOpaqueAgent(DEFAULT_PROJECT_EXECUTION_POLICY), true);
  assert.equal(
    allowsOpaqueAgent({ ...DEFAULT_PROJECT_EXECUTION_POLICY, allowMcp: false }),
    false,
  );
  assert.equal(
    allowsOpaqueAgent({ ...DEFAULT_PROJECT_EXECUTION_POLICY, allowBackgroundJobs: false }),
    true,
  );
});
