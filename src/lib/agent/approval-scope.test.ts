import assert from "node:assert/strict";
import test from "node:test";
import { approvalsForProject, hasScriptApproval } from "./approval-scope.ts";

const approvals = [
  { script: "test", hosts: ["api.example"], projectId: "prj_alpha" },
  { script: "test", hosts: ["api.example", "cdn.example"], projectId: "prj_beta" },
  { script: "lint", hosts: [], projectId: null },
];

test("session approvals are visible only in the project that granted them", () => {
  assert.deepEqual(approvalsForProject(approvals, "prj_alpha"), [approvals[0]]);
  assert.deepEqual(approvalsForProject(approvals, "prj_beta"), [approvals[1]]);
  assert.deepEqual(approvalsForProject(approvals, null), [approvals[2]]);
});

test("an approval covers only the exact script and hosts it granted", () => {
  assert.equal(hasScriptApproval(approvals, "prj_alpha", "test", ["api.example"]), true);
  assert.equal(hasScriptApproval(approvals, "prj_alpha", "test", ["cdn.example"]), false);
  assert.equal(hasScriptApproval(approvals, "prj_beta", "test", ["api.example"]), true);
  assert.equal(hasScriptApproval(approvals, "prj_alpha", "lint", []), false);
  assert.equal(hasScriptApproval(approvals, null, "lint", []), true);
});
