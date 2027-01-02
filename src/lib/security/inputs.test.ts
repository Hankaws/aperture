import assert from "node:assert/strict";
import { test } from "node:test";
import {
  agentInput,
  botChatInput,
  githubPublishInput,
  githubReviewInput,
  idInput,
  mcpConfirmInput,
  modelSourceInput,
  privateChatInput,
  projectSecondModelInput,
  projectExecutionPolicyInput,
  sessionCapInput,
  workspaceSaveInput,
} from "./inputs.ts";
import * as publicInputs from "./inputs.ts";

const composer = {
  mode: "composer",
  instruction: "Fix the off-by-one in listTasks",
  history: [{ role: "user", content: "hi" }],
  files: [{ path: "src/store.ts", content: "export {}" }],
  activePath: "src/store.ts",
  selection: null,
  openTabs: ["src/store.ts"],
  recentPaths: [],
  focusPaths: ["src/store.ts"],
  source: "hosted",
  agentId: null,
  phase: "build",
  approvedPlan: [{ id: "p1", content: "Fix it", status: "pending" }],
  pendingEdits: [],
  browserRuns: { used: 0, unsupported: [] },
  spot: { file: "src/store.ts", line: 3, check: null, element: null },
};

test("a Composer request as the editor sends it passes, extra fields included", () => {
  const parsed = agentInput.parse({ ...composer, someNewField: 1 });
  assert.equal(parsed.instruction, composer.instruction);
  assert.equal(
    (parsed as unknown as { someNewField: number }).someNewField,
    1,
    "unknown keys pass through",
  );
});

test("a Composer request of the wrong shape is refused before the handler", () => {
  for (const bad of [
    { ...composer, mode: "root" },
    { ...composer, instruction: { $ne: "" } },
    { ...composer, files: [{ path: "a.ts", content: 1 }] },
    { ...composer, history: "not a list" },
    { ...composer, approvedPlan: ["not an object"] },
    { ...composer, selection: "src/store.ts" },
    null,
  ]) {
    assert.equal(agentInput.safeParse(bad).success, false, JSON.stringify(bad)?.slice(0, 80));
  }
});

test("GitHub publish takes edits and deletions, and nothing else", () => {
  const ok = {
    owner: "o",
    repo: "r",
    branch: "main",
    baseSha: "a".repeat(40),
    mode: "pr",
    message: "m",
    changes: [
      { path: "a.ts", content: "x" },
      { path: "b.ts", deleted: true },
    ],
  };
  assert.equal(githubPublishInput.safeParse(ok).success, true);
  assert.equal(githubPublishInput.safeParse({ ...ok, mode: "force" }).success, false);
  assert.equal(
    githubPublishInput.safeParse({ ...ok, changes: [{ path: "a.ts", deleted: "yes" }] }).success,
    false,
  );
  assert.equal(githubPublishInput.safeParse({ ...ok, owner: ["o"] }).success, false);
  assert.equal(
    githubReviewInput.safeParse({
      owner: "o",
      repo: "r",
      pull: 1,
      sha: "s",
      body: "b",
      comments: [1],
    }).success,
    false,
  );
});

test("small inputs are checked for type and size", () => {
  assert.equal(idInput.safeParse("ag_123").success, true);
  assert.equal(idInput.safeParse("").success, false);
  assert.equal(idInput.safeParse({}).success, false);
  assert.equal(modelSourceInput.safeParse("anthropic").success, true);
  assert.equal(modelSourceInput.safeParse("admin").success, false);
  assert.equal(sessionCapInput.safeParse({ on: true, turns: 10, cents: 500 }).success, true);
  assert.equal(sessionCapInput.safeParse({ on: "yes", turns: 10, cents: 500 }).success, false);
  assert.equal(
    sessionCapInput.safeParse({ on: true, turns: Number.POSITIVE_INFINITY, cents: 1 }).success,
    false,
  );
  const confirm = { server: "s", tool: "t", args: "{}" };
  assert.equal(mcpConfirmInput.safeParse(confirm).success, true);
  for (const [projectId, ok] of [
    ["prj_1", true],
    [null, true],
    ["other", false],
  ])
    assert.equal(mcpConfirmInput.safeParse({ ...confirm, projectId }).success, ok);
  assert.equal(
    mcpConfirmInput.safeParse({ server: "s", tool: "t", args: { a: 1 } }).success,
    false,
  );
  assert.equal(
    workspaceSaveInput.safeParse({ name: "p", files: { "a.ts": "x" }, baseRevision: null }).success,
    true,
  );
  assert.equal(
    workspaceSaveInput.safeParse({ name: "p", files: { "a.ts": 1 }, baseRevision: null }).success,
    false,
  );
});

test("the schemas are Standard Schema validators, which createServerFn accepts", () => {
  for (const schema of [agentInput, githubPublishInput, idInput]) {
    assert.equal(
      typeof (schema as unknown as { "~standard": { validate: unknown } })["~standard"].validate,
      "function",
    );
  }
});

test("nested input validation preserves server-issued grants for the guard, not client authority", () => {
  const approvalId = "a9f3d9e4-3b15-4e90-8a27-4e6c6c0c1f55";
  const approvedScripts = [
    { script: "test", hosts: ["outside.example"], projectId: "prj_one", approvalId },
  ];
  assert.deepEqual(
    agentInput.parse({ ...composer, approvedScripts }).approvedScripts,
    approvedScripts,
  );
  assert.equal(
    agentInput.safeParse({
      ...composer,
      approvedScripts: [{ ...approvedScripts[0], approvalId: undefined }],
    }).success,
    true,
  );
});

test("a chat answer by another model names one of the providers", () => {
  const turns = [{ role: "user", text: "Hi" }];
  for (const input of [privateChatInput, botChatInput]) {
    const chat = { owner: "o", repo: "r", turns };
    assert.equal(input.parse(chat).provider, undefined);
    assert.equal(input.parse({ ...chat, provider: "anthropic" }).provider, "anthropic");
    for (const provider of ["custom", "hosted", "https://models.example", "", null])
      assert.equal(input.safeParse({ ...chat, provider }).success, false, String(provider));
  }
});

test("a second model is a provider or an endpoint, or none, for one project", () => {
  const ok = (source: unknown) =>
    projectSecondModelInput.safeParse({ projectId: "prj_1", source }).success;
  for (const source of ["openai", "custom", null]) assert.equal(ok(source), true);
  // Not left out: that would not say whether to take it away.
  for (const source of ["local", "hosted", "", undefined]) assert.equal(ok(source), false);
});

test("community project policy requests reject malformed settings and discard billing or ownership claims", () => {
  const policy = {
    projectId: "prj_saved",
    allowScripts: true,
    allowExternalNetwork: false,
    allowMcp: false,
    allowBackgroundJobs: true,
  };
  assert.deepEqual(
    projectExecutionPolicyInput.parse({
      ...policy,
      userId: "spoofed",
      plan: "team",
      sandboxCap: 9999,
      subscriptionId: "legacy",
    }),
    policy,
  );
  for (const bad of [
    { ...policy, projectId: "../prj_saved" },
    { ...policy, projectId: null },
    { ...policy, allowScripts: "true" },
    { ...policy, allowExternalNetwork: 1 },
    { ...policy, allowMcp: undefined },
    { ...policy, allowBackgroundJobs: null },
  ]) {
    assert.equal(projectExecutionPolicyInput.safeParse(bad).success, false);
  }
  for (const name of ["polarCheckoutInput", "polarPortalInput"])
    assert.equal(Object.hasOwn(publicInputs, name), false, name);
});
