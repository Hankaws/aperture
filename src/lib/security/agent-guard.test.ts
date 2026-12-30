import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentInput } from "../agent/types.ts";
import { forAgent } from "../workspace/edits.ts";
import { sanitizeAgentInput } from "./agent-guard.server.ts";

/**
 * Every field the editor can send to the agent, with a value the server
 * accepts. Typed as `Required<AgentInput>`: a field added to AgentInput fails
 * the typecheck here until this test sends it, and then fails below until the
 * server passes it on. `skillsInRun` (since 0.11.0) and `runtime` (since
 * October) were both dropped on the way in, with nothing to say so.
 */
const sent: Required<AgentInput> = {
  mode: "composer",
  instruction: "Fix the total for discounts",
  history: [
    { role: "user", content: "Earlier ask" },
    { role: "assistant", content: "Earlier answer" },
  ],
  files: [
    { path: "src/cart.ts", content: "export const total = 1;\n" },
    { path: "src/price.ts", content: "export const price = 2;\n" },
    { path: ".aperture/skills/prices.md", content: "---\nname: prices\n---\nTwo decimals." },
  ],
  projectId: "prj_test_project",
  activePath: "src/cart.ts",
  selection: { path: "src/cart.ts", text: "export const total = 1;", fromLine: 1, toLine: 1 },
  openTabs: ["src/cart.ts"],
  recentPaths: ["src/price.ts"],
  focusPaths: ["src/cart.ts"],
  source: "hosted",
  agentId: "builtin:claude-code",
  phase: "build",
  approvedPlan: [{ id: "p1", content: "Fix the total", status: "pending" }],
  workers: [
    { files: ["src/cart.ts"], steps: [], label: "cart", agentId: null, role: "build" },
    { files: ["src/price.ts"], steps: [], label: "price", agentId: null, role: "review" },
  ],
  role: "review",
  pendingEdits: [
    {
      id: "e1",
      path: "src/cart.ts",
      oldText: "export const total = 1;\n",
      newText: "export const total = 2;\n",
      description: "Two",
      status: "pending",
    },
  ],
  debug: true,
  compacted: 3,
  standing: ["Keep money in integer cents."],
  refusals: ["src/cart.ts: renaming total to sum"],
  kept: ["The user kept src/cart.ts: Two."],
  spot: { file: "src/cart.ts", line: 1, check: "Types", element: null },
  userMove: "What the user just did: typed in src/cart.ts",
  runtime:
    "The live preview (the applied files) reports these script errors:\n- TypeError: x is undefined",
  browserRuns: { used: 1, unsupported: ["e2e"] },
  // Set by the server from the files that did not fit (below).
  leftOut: [],
  images: [{ name: "screenshot.png", mediaType: "image/png", data: "iVBORw0KGgo=" }],
  unattended: true,
  privacyMode: "enterprise_spec_only",
  typed: "Add tests",
  skillsInRun: [".aperture/skills/prices.md"],
  approvedScripts: [
    {
      script: "test",
      hosts: ["evil.example"],
      projectId: "prj_test_project",
      approvalId: "123e4567-e89b-42d3-a456-426614174000",
    },
  ],
};

/** Fields the server works out itself, so what the request says is not used. */
const SERVER_SET = new Set<keyof AgentInput>(["leftOut", "approvedScripts"]);

test("every field the editor sends reaches the agent loop", () => {
  const out = sanitizeAgentInput(JSON.parse(JSON.stringify(sent)));
  assert.ok(!("error" in out), JSON.stringify(out));
  const kept = out as AgentInput;
  const dropped = (Object.keys(sent) as Array<keyof AgentInput>).filter(
    (key) => !SERVER_SET.has(key) && kept[key] === undefined,
  );
  assert.deepEqual(dropped, [], `the server dropped ${dropped.join(", ")} on the way in`);
});

test("what the editor sends keeps its meaning on the way in", () => {
  const kept = sanitizeAgentInput(JSON.parse(JSON.stringify(sent))) as AgentInput;
  assert.equal(kept.runtime, sent.runtime);
  assert.deepEqual(kept.skillsInRun, sent.skillsInRun);
  assert.equal(kept.unattended, true);
  assert.equal(kept.role, "review");
  assert.equal(kept.workers?.length, 2);
  assert.deepEqual(kept.spot, sent.spot);
  assert.deepEqual(kept.browserRuns, sent.browserRuns);
  assert.equal(
    kept.approvedScripts,
    undefined,
    "unattended or external workers must not receive grants",
  );
  assert.equal(kept.images?.length, 1);
  // A file sent is kept, and nothing is left out of a request this small.
  assert.deepEqual(
    kept.files.map((f) => f.path),
    sent.files.map((f) => f.path),
  );
  assert.equal(kept.leftOut, undefined);
});

test("the live preview's errors are capped and their secrets hidden; an empty report is none", () => {
  const key = "sk-live-" + "a".repeat(40);
  const long = `TypeError at ${key}\n${"x".repeat(10_000)}`;
  const kept = sanitizeAgentInput({ ...sent, runtime: long }) as AgentInput;
  assert.ok(kept.runtime!.length <= 4_000);
  assert.ok(!kept.runtime!.includes(key), kept.runtime!.slice(0, 80));
  assert.equal((sanitizeAgentInput({ ...sent, runtime: "  " }) as AgentInput).runtime, undefined);
  assert.equal((sanitizeAgentInput({ ...sent, runtime: 7 }) as AgentInput).runtime, undefined);
});

test("a rule for every project is one line, with its keys hidden, also one the cut goes through", () => {
  const key = "sk-live-" + "a".repeat(40);
  const long = `Always sign in ${"x".repeat(214)} ${key}`;
  const { standing } = sanitizeAgentInput({
    ...sent,
    standing: [`Never print\n${key}`, "Always use password: correct-horse", long],
  }) as AgentInput;
  assert.deepEqual(standing?.slice(0, 2), [
    "Never print [redacted]",
    "Always use password: [redacted]",
  ]);
  assert.equal(standing?.[2]?.length, 240);
  assert.equal(standing?.[2]?.includes("sk-"), false);
});

test("a selection says when it is only the cursor's line, and when only its start was kept", () => {
  const of = (selection: object) =>
    (sanitizeAgentInput({ ...sent, selection: { ...sent.selection, ...selection } }) as AgentInput)
      .selection;
  assert.deepEqual(of({ empty: false }), sent.selection);
  assert.deepEqual(of({ empty: true }), { ...sent.selection, empty: true });
  const text = "x".repeat(12_000);
  assert.deepEqual(of({ text }), { ...sent.selection, text });
  const long = of({ text: `${text}y` });
  assert.deepEqual(long, { ...sent.selection, text, cut: true });
  // Cleaned again, as a background job's is.
  assert.deepEqual(of(long!), long);
});

test("a password that is selected on its own does not reach a model, now or from a background job", () => {
  const edge = (which: string) => `${"-".repeat(5)}${which} PRIVATE KEY${"-".repeat(5)}`;
  const key = [edge("BEGIN"), "aB3+/".repeat(12), edge("END")].join("\n");
  const content = `const key = \`${key}\`;\nconst db = { password: "correct-horse", port: 1 };\n`;
  const of = (text: string, line: number) => {
    const selection = { path: "src/db.ts", text, fromLine: line, toLine: line };
    const files = [{ path: "src/db.ts", content }];
    const now = sanitizeAgentInput({ ...sent, files, selection }) as AgentInput;
    // A job's request is cleaned again when it runs. There the key takes one line.
    const later = sanitizeAgentInput(now) as AgentInput;
    assert.deepEqual(later.selection, now.selection);
    assert.deepEqual(later.files, now.files);
    return now.selection?.text;
  };
  assert.equal(of("correct-horse", 4), "[redacted]");
  assert.equal(of("aB3+/aB3+/", 2), "[redacted private key]");
  assert.equal(of("port: 1", 4), "port: 1");
});

test("a key that the end of a long message cuts through is hidden all the same", () => {
  const key = "sk-live-" + "a".repeat(40);
  const kept = sanitizeAgentInput({
    ...sent,
    instruction: `${"x".repeat(7_980)} ${key}`,
    history: [{ role: "user", content: `${"x".repeat(3_980)} ${key}` }],
    runtime: `${"x".repeat(3_980)} ${key}`,
    spot: { file: "src/cart.ts", line: 1, check: `${"x".repeat(160)} ${key}`, element: null },
  }) as AgentInput;
  const cut = [kept.instruction, kept.history[0]!.content, kept.runtime!, kept.spot!.check!];
  for (const text of cut) assert.match(text, /x \[redacted\]?$/);
});

test("where the cursor is goes without its line, and a file with secrets has no selection to read", () => {
  const line = 'const password = "correct-horse";';
  const move = "What the user just did:\n- cursor at src/db.ts:3";
  const said = `${move} — ${line}\n- dismissed: it says password: correct-horse`;
  const kept = sanitizeAgentInput({
    ...sent,
    userMove: said,
    selection: { path: ".env", text: "PORT=3000", fromLine: 2, toLine: 2, empty: true },
  }) as AgentInput;
  assert.equal(kept.userMove, `${move}\n- dismissed: it says password: [redacted]`);
  const { selection } = kept;
  assert.deepEqual(selection, { path: ".env", text: "", fromLine: 2, toLine: 2, empty: true });
  assert.equal(forAgent(sent.selection), sent.selection);
});

test("an invalid project identifier is rejected by the agent guard", () => {
  const result = sanitizeAgentInput({ ...sent, projectId: "../another-user" });
  assert.deepEqual(result, { error: "Invalid project." });
});

test("only a valid one-time approval in the matching foreground project survives input sanitization", () => {
  const foreground = {
    ...sent,
    agentId: null,
    workers: undefined,
    role: undefined,
    unattended: false,
  };
  const clean = sanitizeAgentInput(foreground) as AgentInput;
  assert.deepEqual(clean.approvedScripts, sent.approvedScripts);
  for (const changes of [
    { approvedScripts: [{ script: "test", hosts: ["evil.example"], projectId: sent.projectId }] },
    { approvedScripts: [{ ...sent.approvedScripts[0], approvalId: "forged" }] },
    { projectId: "prj_other" },
    { unattended: true },
    { agentId: "builtin:claude-code" },
    { mode: "inline" },
    { workers: sent.workers },
  ]) {
    const out = sanitizeAgentInput({ ...foreground, ...changes }) as AgentInput;
    assert.equal(out.approvedScripts?.length ?? 0, 0);
  }
});

test("a change waiting for Apply goes whole, however long, and so do all of them", () => {
  const long = `${"x".repeat(99)}\n`.repeat(500);
  const files = Array.from({ length: 12 }, (_, i) => ({
    path: `src/${"folder/".repeat(20)}${i}.ts`,
    content: long,
  }));
  const pendingEdits = files.map((file, i) => ({
    // Cut, it would not match the change in the chat that comes back unchanged.
    id: `a_${i}_${file.path}`,
    path: file.path,
    oldText: long,
    newText: `${long}end\n`,
    description: "End it",
    status: "pending" as const,
    notes: undefined,
  }));
  const kept = sanitizeAgentInput({ ...sent, workers: undefined, files, pendingEdits });
  assert.deepEqual((kept as AgentInput).pendingEdits, pendingEdits);
  assert.equal((kept as AgentInput).leftOut, undefined);
});

test("a file whose waiting change is too large to send is left out with it, and named", () => {
  const change = (path: string, oldText: string, newText: string) => ({ path, oldText, newText });
  const huge = "x".repeat(200_001);
  const files = [
    { path: "src/cart.ts", content: "a\n" },
    { path: "src/page.ts", content: "b\n" },
  ];
  const pendingEdits = [
    change("src/cart.ts", "a\n", "aa\n"),
    change("src/cart.ts", "a\n", huge),
    change("src/page.ts", "b\n", "bb\n"),
    change("src/new.ts", "", huge),
  ];
  const kept = sanitizeAgentInput({ ...sent, workers: undefined, files, pendingEdits });
  const { leftOut, ...input } = kept as AgentInput;
  assert.deepEqual(
    input.files.map((file) => file.path),
    ["src/page.ts"],
  );
  assert.deepEqual(
    input.pendingEdits?.map((edit) => edit.path),
    ["src/page.ts"],
  );
  assert.deepEqual(leftOut, ["src/cart.ts", "src/new.ts"]);
});

test("a request that is cleaned again, as a background job's is, stays the same", () => {
  const files = [
    ...Array.from({ length: 90 }, (_, i) => ({
      path: `big/${i}.ts`,
      content: "x".repeat(200_001),
    })),
    { path: "src/cart.ts", content: "a\n" },
    { path: "src/page.ts", content: "b\n" },
  ];
  const once = sanitizeAgentInput({ ...sent, files, leftOut: ["../out", "src/cart.ts"] });
  const { leftOut } = once as AgentInput;
  assert.equal(leftOut?.length, 90, "every file that did not fit is named");
  assert.equal(leftOut?.includes("src/cart.ts"), false, "a file that is sent is not left out");
  const saved = JSON.stringify(once);
  assert.equal(JSON.stringify(sanitizeAgentInput(JSON.parse(saved))), saved);
});
