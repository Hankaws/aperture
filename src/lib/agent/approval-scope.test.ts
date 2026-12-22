import assert from "node:assert/strict";
import test from "node:test";
import { scriptApprovalFor } from "./approval-scope.ts";
import type { AgentInput } from "./types.ts";
const approvalId = "123e4567-e89b-42d3-a456-426614174000";
const input: AgentInput = {
  mode: "composer",
  instruction: "Check",
  history: [],
  files: [],
  projectId: "prj_alpha",
  approvedScripts: [
    { script: "test", hosts: ["api.example", "cdn.example"], projectId: "prj_alpha", approvalId },
  ],
};

test("only a matching token, script, exact hosts and project can request escalation", () => {
  assert.equal(scriptApprovalFor(input, "test", ["cdn.example", "api.example"]), approvalId);
  assert.equal(scriptApprovalFor(input, "test", ["api.example"]), undefined);
  assert.equal(scriptApprovalFor(input, "lint", ["cdn.example", "api.example"]), undefined);
  assert.equal(
    scriptApprovalFor({ ...input, projectId: "prj_beta" }, "test", ["cdn.example", "api.example"]),
    undefined,
  );
  assert.equal(
    scriptApprovalFor(
      { ...input, approvedScripts: [{ ...input.approvedScripts![0]!, approvalId: undefined }] },
      "test",
      ["cdn.example", "api.example"],
    ),
    undefined,
  );
});

test("unattended, inline, external and crew runs cannot request escalation", () => {
  for (const extra of [
    { unattended: true },
    { agentId: "builtin:claude-code" },
    { mode: "inline" as const },
    { role: "review" as const },
    { role: "build" as const },
    {
      workers: [{ label: "A", files: ["a.ts"], steps: [], agentId: null, role: "build" as const }],
    },
  ])
    assert.equal(
      scriptApprovalFor({ ...input, ...extra }, "test", ["cdn.example", "api.example"]),
      undefined,
    );
});
