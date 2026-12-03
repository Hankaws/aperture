import assert from "node:assert/strict";
import test from "node:test";
import { AGENT_CHECK_WORKFLOW_PATH, checkOffer, workflowToCommit } from "./agent-check-workflow.ts";

test("a token that can push may open the check, and anything else sends the comment", () => {
  assert.equal(checkOffer(200, true), "open");
  assert.equal(checkOffer(200, false), "send");
  assert.equal(checkOffer(200, undefined), "send");
  assert.equal(checkOffer(404, true), "send");
  assert.equal(checkOffer(403, undefined), "send");
  assert.equal(checkOffer(401, undefined), "connect");
});

test("the committed workflow is the file, not the path comment", () => {
  const file = workflowToCommit({ manager: "npm", locked: true });
  assert.ok(file.startsWith("name: Aperture Agent Check\n"));
  assert.ok(!file.includes(AGENT_CHECK_WORKFLOW_PATH));
  assert.ok(file.endsWith("\n"));
});
