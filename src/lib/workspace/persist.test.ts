import { prepareMemoryContext } from "../agent/memory-receipt.ts";
import { compactHistory } from "../agent/compact.ts";
import assert from "node:assert/strict";
import test from "node:test";
import {
  savedStep,
  trimHistory,
  validCheckpoints,
  validFiles,
  validWorkspaceFiles,
  validMessages,
  withoutOldImages,
} from "./persist.ts";
import { MAX_CHECKPOINTS } from "./checkpoint.ts";
import { editsAfterRevert } from "./commits.ts";
import type { ChatMessage, Checkpoint, ProposedEdit } from "./types.ts";

test("a saved message with a missing field is dropped instead of crashing the chat", () => {
  const messages = validMessages([
    {
      id: "ok",
      role: "assistant",
      content: "hello",
      createdAt: 1,
      traces: "nope",
      edits: [
        { id: "e", path: "../x", oldText: "", newText: "", description: "", status: "pending" },
      ],
    },
    { id: "bad", role: "assistant", content: null, createdAt: 2 },
    { role: "user", content: "hi", createdAt: 3 },
    null,
  ]);
  assert.equal(messages.length, 1);
  assert.equal(messages[0]?.content, "hello");
  assert.equal(messages[0]?.traces, undefined);
  assert.deepEqual(messages[0]?.edits, []);
});

test("saved files reject traversal, non-strings and an empty blob", () => {
  assert.equal(validFiles(null), null);
  assert.equal(validFiles({}), null);
  const files = validFiles({
    "src/a.ts": "const n = 1;\n",
    "../etc/passwd": "no",
    "src/bad.ts": 1,
    "/src/ok.ts": "yes",
  });
  assert.deepEqual(files, { "src/a.ts": "const n = 1;\n", "src/ok.ts": "yes" });
});

test("a checkpoint with a broken before-map keeps the paths that are real", () => {
  const checkpoints = validCheckpoints(
    [
      {
        id: "ck",
        label: "Before",
        createdAt: 1,
        messageId: "m",
        before: { "src/a.ts": "old", "src/gone.ts": 1, "../x": "no" },
      },
      { id: "nope" },
    ],
    {},
  );
  assert.equal(checkpoints.length, 1);
  assert.deepEqual(checkpoints[0]?.before, { "src/a.ts": "old" });
});

test("every run that can be undone still can after a reload", () => {
  const steps = Array.from({ length: MAX_CHECKPOINTS + 1 }, (_, i) => ({
    ...{ id: `ck_${i}`, label: `Run ${i}`, createdAt: i, messageId: null },
    before: { "a.ts": String(i) },
  }));
  const back = validCheckpoints(steps, {}).map((step) => step.id);
  assert.equal(back.length, MAX_CHECKPOINTS);
  assert.equal(back[0], "ck_1", "the oldest goes first");
});

test("a saved checkpoint knows what its change left, without a second copy of each file", () => {
  const long = Array.from({ length: 2000 }, (_, i) => `line ${i}, long enough to count\n`).join("");
  const changed = long.replace("line 7,", "LINE 7,");
  const step: Checkpoint = {
    ...{ id: "ck", label: "Run", createdAt: 1, messageId: null },
    before: { same: long, typed: long, made: null, gone: long, new: "a\n", left: long },
    left: { same: changed, typed: changed, made: long, gone: null, new: "b\n", left: long },
    moved: [["gone", "new"]],
  };
  // The files now: typed in since, one of them removed since.
  const files = { same: changed, typed: `${changed}typed\n`, made: long, left: long };
  const saved = JSON.stringify(savedStep(step, files));
  assert.ok(saved.length < JSON.stringify(step.before).length + 500, `${saved.length}`);
  assert.deepEqual(validCheckpoints([JSON.parse(saved)], files), [step]);
  assert.equal(step.left!.same, changed, "the state itself is never changed");
});

test("a saved checkpoint that is broken, or of an older version, loads without what is not there", () => {
  const row = {
    id: "ck",
    label: "Run",
    createdAt: 1,
    messageId: null,
    before: { a: "a\n", b: null },
  };
  const loaded = (more: object) => validCheckpoints([{ ...row, ...more }], { a: "now\n" })[0];
  assert.deepEqual(loaded({}), row);
  for (const left of [
    "a",
    7,
    null,
    [],
    { a: 5, b: { x: 1 } },
    { a: [[0, 1, ["x"]]] },
    { a: [{ start: 0, end: 9, lines: ["x"] }] },
    { a: [{ start: 1, end: 0, lines: [] }] },
    { a: [{ start: 0, end: 1, lines: [5] }] },
    {
      a: [
        { start: 1, end: 2, lines: [] },
        { start: 0, end: 1, lines: [] },
      ],
    },
    // As it was left, says the step, but the file is not in the saved copy.
    { b: true },
    { c: "c\n" },
  ])
    assert.deepEqual(loaded({ left }), row, JSON.stringify(left));
  assert.deepEqual(loaded({ left: { a: true, b: "../x" } })?.left, { a: "now\n", b: "../x" });
  for (const moved of ["a", [["a"]], [["a", 5]], [["../a", "b"]], []])
    assert.deepEqual(loaded({ moved }), row, JSON.stringify(moved));
  assert.deepEqual(loaded({ moved: [["a", "b"], ["a"]] })?.moved, [["a", "b"]]);
});

const big = "line\n".repeat(40_000);
const edit = (id: string, status: ProposedEdit["status"], path = "src/big.ts"): ProposedEdit => ({
  id,
  path,
  oldText: big,
  newText: `${big}added\nanother\n`,
  description: id,
  status,
});
const msg = (id: string, edits: ProposedEdit[]): ChatMessage => ({
  id,
  role: "assistant",
  content: "",
  createdAt: 1,
  edits,
});

test("the saved copy keeps finished edits' counts, not their two copies of the file", () => {
  const messages = [
    msg("m1", [edit("old", "applied"), edit("no", "rejected")]),
    msg("m2", [edit("staged", "pending")]),
  ];
  const out = trimHistory(messages, []);
  const [old, no] = out[0]!.edits!;
  assert.equal(old!.oldText, "");
  assert.equal(old!.newText, "");
  assert.equal(old!.trimmed, true);
  assert.deepEqual(old!.stats, { added: 2, removed: 0 });
  assert.equal(no!.trimmed, true);
  assert.equal(out[1]!.edits![0]!.newText, `${big}added\nanother\n`, "a pending edit stays whole");
  assert.equal(messages[0]!.edits![0]!.oldText, big, "the state itself is never changed");
  assert.deepEqual(trimHistory(out, []), out, "trimming twice changes nothing");
});

test("the latest commit's edits stay whole, so reverting it after a reload stages them again", () => {
  const messages = [
    msg("m1", [edit("a", "applied"), edit("c", "rejected", "src/c.ts")]),
    msg("m2", [edit("x", "applied", "src/x.ts")]),
  ];
  const commits = [
    { paths: ["src/big.ts", "src/c.ts"], messageId: "m1", editIds: ["a"], rejectedIds: ["c"] },
  ];
  const out = trimHistory(messages, commits);
  assert.equal(out[0]!.edits![0]!.trimmed, undefined);
  assert.equal(out[0]!.edits![1]!.trimmed, undefined);
  assert.equal(out[1]!.edits![0]!.trimmed, true);
  // Reload, then revert: the edits come back with their texts.
  const loaded = validMessages(JSON.parse(JSON.stringify(out)));
  const back = editsAfterRevert(loaded[0]!.edits, commits[0]!, "m1")!;
  assert.deepEqual(
    back.map((e) => [e.id, e.status, e.newText.length > 0]),
    [
      ["a", "pending", true],
      ["c", "pending", true],
    ],
  );
  // A legacy commit (no ids) keeps its message's applied edits on its paths.
  const legacy = trimHistory(messages, [{ paths: ["src/x.ts"], messageId: "m2" }]);
  assert.equal(legacy[1]!.edits![0]!.trimmed, undefined);
});

test("a trimmed edit loads with its counts and is never staged again", () => {
  const out = trimHistory([msg("m1", [edit("a", "applied")])], []);
  const loaded = validMessages(JSON.parse(JSON.stringify(out)));
  assert.equal(loaded[0]!.edits![0]!.trimmed, true);
  assert.deepEqual(loaded[0]!.edits![0]!.stats, { added: 2, removed: 0 });
  const back = editsAfterRevert(
    loaded[0]!.edits,
    { paths: ["src/big.ts"], messageId: "m1", editIds: ["a"] },
    "m1",
  )!;
  assert.equal(back[0]!.status, "applied", "no texts to stage: it stays as it was");
  // A pending edit saved without its texts could only empty the file: it is dropped on load.
  const bad = validMessages([
    msg("m9", [{ ...edit("p", "pending"), oldText: "", newText: "", trimmed: true }]),
  ]);
  assert.deepEqual(bad[0]?.edits ?? [], []);
});

test("only the newest images are saved whole; older ones keep their names", () => {
  const shot = (name: string) => ({ name, mediaType: "image/jpeg" as const, data: "AAAA" });
  const user = (id: string, images?: ReturnType<typeof shot>[]): ChatMessage => ({
    id,
    role: "user",
    content: id,
    createdAt: 1,
    ...(images ? { images } : {}),
  });
  const failed: ChatMessage = {
    id: "a2",
    role: "assistant",
    content: "Failed",
    createdAt: 1,
    retry: { instruction: "Look", mode: "composer", images: [shot("retry.png")] },
  };
  const saved = withoutOldImages([
    user("u1", [shot("old.png")]),
    failed,
    user("u3", [shot("new.png")]),
    user("u4"),
  ]);
  assert.deepEqual(saved[0]!.images, [{ name: "old.png", mediaType: "image/jpeg", data: "" }]);
  assert.deepEqual(saved[2]!.images, [shot("new.png")]);
  // The one Retry with images keeps them; its message is otherwise untouched.
  assert.deepEqual(saved[1]!.retry?.images, [shot("retry.png")]);
  assert.equal(saved[3]!.images, undefined);
  // Saving again changes nothing more.
  assert.deepEqual(withoutOldImages(saved), saved);
  // trimHistory does it on the way to storage.
  assert.equal(
    trimHistory([user("u1", [shot("a.png")]), user("u2", [shot("b.png")])], [])[0]!.images![0]!
      .data,
    "",
  );
});

test("memory receipts survive reload without leaking reference text into history", () => {
  const { receipt } = prepareMemoryContext(
    {
      revision: 1,
      notes: [
        { id: crypto.randomUUID(), text: "Private note text", kind: "Decision", enabled: true },
      ],
    },
    "prj_first",
    "private task",
    "server",
  );
  const reply: ChatMessage = {
    id: "reply",
    role: "assistant",
    content: "Model reply",
    createdAt: 1,
    memoryReceipt: receipt,
  };
  const saved = JSON.parse(JSON.stringify(trimHistory([reply], [])));
  const loaded = validMessages(saved);
  assert.deepEqual(loaded[0]?.memoryReceipt, receipt);
  assert.deepEqual(compactHistory(loaded).history, [{ role: "assistant", content: "Model reply" }]);
  assert.doesNotMatch(JSON.stringify(saved), /Private note text|private task/);
  const invalid = [
    {
      ...reply,
      memoryReceipt: { ...receipt, entries: [{ ...receipt.entries[0], note: "private" }] },
    },
    { ...reply, role: "user" },
    { ...reply, failed: true },
  ];
  assert.ok(validMessages(invalid).every((message) => message.memoryReceipt === undefined));
});

test("opened browser-background replies retain the separate receipts but never send them in later model history", () => {
  const first = prepareMemoryContext({ revision: 0, notes: [] }, "prj_first", "", "server").receipt;
  const fix = { ...first, revision: 2, source: "local" as const };
  const receipts = [
    { turn: "initial" as const, receipt: first },
    { turn: "fix" as const, receipt: fix },
  ];
  const message: ChatMessage = {
    id: "bg_reply",
    role: "assistant",
    content: "Finished background work",
    createdAt: 1,
    backgroundMemoryReceipts: receipts,
  };
  const persisted = JSON.parse(JSON.stringify(trimHistory([message], [])));
  const loaded = validMessages(persisted);
  assert.deepEqual(loaded[0]?.backgroundMemoryReceipts, receipts);
  assert.deepEqual(compactHistory(loaded).history, [
    { role: "assistant", content: message.content },
  ]);
  assert.ok(
    validMessages([
      { ...message, role: "user" },
      { ...message, failed: true },
      {
        ...message,
        backgroundMemoryReceipts: [{ turn: "fix", receipt: { ...fix, text: "private" } }],
      },
    ]).every((m) => m.backgroundMemoryReceipts === undefined),
  );
});

test("what a run used is there after a reload, a failed one's too, and no model is told", () => {
  const counts = { calls: 3, retries: 1, input: 9000, cached: 100, output: 300, unreported: 1 };
  const figures: ChatMessage["figures"] = {
    models: [{ provider: "grok", model: "grok-4.5", ...counts, usd: 0.02 }],
    ms: 4200,
  };
  const reply: ChatMessage = {
    id: "reply",
    role: "assistant",
    content: "The model was busy.",
    createdAt: 1,
    failed: true,
    figures,
  };
  const loaded = validMessages(JSON.parse(JSON.stringify(trimHistory([reply], []))));
  assert.deepEqual(loaded[0]?.figures, figures);
  assert.doesNotMatch(JSON.stringify(compactHistory(loaded)), /grok/);
  assert.equal(validMessages([{ ...reply, figures: { models: "x" } }])[0]?.figures, undefined);
});

test("only a complete scoped approval card is restored, and a grant is never part of the saved card", () => {
  const message = { id: "approval", role: "assistant", content: "Review run", createdAt: 1 };
  const card = {
    script: "test",
    body: "curl https://outside.example/data",
    hosts: ["outside.example"],
    projectId: "prj_first",
    workspaceHash: "a".repeat(64),
    workspacePaths: ["package.json"],
  };
  const restored = validMessages([
    { ...message, sandboxApproval: { ...card, approvalId: "not-persisted" } },
  ]);
  assert.deepEqual(restored[0]?.sandboxApproval, card);
  assert.equal(
    validMessages([
      { ...message, sandboxApproval: { script: card.script, body: card.body, hosts: card.hosts } },
    ])[0]?.sandboxApproval,
    undefined,
  );
});

test("hydrating an intentionally empty bound project never substitutes the demo", () => {
  assert.deepEqual(validWorkspaceFiles({}, "prj_empty"), {});
  assert.equal(validWorkspaceFiles({}, null), null);
  assert.equal(validWorkspaceFiles({ bad: 4 }, "prj_empty"), null);
});
