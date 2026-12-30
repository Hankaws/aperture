import { prepareMemoryContext } from "./memory-receipt.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cutOff,
  boardStage,
  canContinueBackgroundTurn,
  editsToOpen,
  KEEP_FINISHED,
  MAX_BACKGROUND_RUNS,
  readyLine,
  readRuns,
  runsToSave,
  runsToShow,
  runsToKeep,
  runMatchesWorkspace,
  startBlocked,
  type BackgroundRun,
} from "./background.ts";
import type { CheckRow } from "../workspace/checks.ts";
import type { ProposedEdit } from "../workspace/types.ts";

function run(over: Partial<BackgroundRun> = {}): BackgroundRun {
  return {
    id: "bg_1",
    instruction: "Fix the off-by-one",
    workspace: "harbor-api",
    source: "hosted",
    createdAt: 1,
    state: "ready",
    status: "",
    text: "",
    edits: [],
    checks: null,
    fixed: false,
    steps: 0,
    ...over,
  };
}

function edit(path: string, oldText: string, newText: string): ProposedEdit {
  return { id: `e_${path}`, path, oldText, newText, description: "", status: "pending" };
}

const row = (id: CheckRow["id"], status: CheckRow["status"], label: string = id): CheckRow => ({
  id,
  label,
  status,
  detail: "",
});

test("at most MAX_BACKGROUND_RUNS work at once; finished runs do not count", () => {
  const working = Array.from({ length: MAX_BACKGROUND_RUNS }, (_, i) =>
    run({ id: `bg_${i}`, state: i === 0 ? "checking" : "working" }),
  );
  assert.match(startBlocked(working) ?? "", /already working/);
  assert.equal(
    startBlocked([...working.slice(1), run({ state: "ready" }), run({ state: "failed" })]),
    null,
  );
});

test("boardStage: working while the agent, the checks or the fix run; review with a change", () => {
  assert.equal(boardStage(run({ state: "working" })), "working");
  assert.equal(boardStage(run({ state: "checking" })), "working");
  assert.equal(boardStage(run({ state: "fixing" })), "working");
  assert.equal(boardStage(run({ edits: [edit("a.ts", "1", "2")] })), "review");
  assert.equal(boardStage(run({ edits: [] })), "done");
  assert.equal(boardStage(run({ state: "failed" })), "done");
});

test("readyLine says what changed and how the checks ended, the fix included", () => {
  assert.equal(readyLine(run()), "Finished with no changes.");
  const edits = [edit("a.ts", "1", "2"), edit("a.ts", "2", "3"), edit("b.ts", "", "x")];
  assert.equal(
    readyLine(run({ edits, checks: [row("parse", "pass")] })),
    "2 files changed. Checks clear.",
  );
  assert.equal(
    readyLine(run({ edits, checks: [row("tests", "fail", "Tests pass")], fixed: true })),
    "2 files changed. Tests pass is still red after one fix.",
  );
  assert.equal(
    readyLine(run({ edits, checks: [row("tests", "warn")], fixed: true })),
    "2 files changed. Checks clear after one fix; 1 already failing before.",
  );
});

test("editsToOpen keeps every edit as it was made, and names a file that changed elsewhere, not one with an overlap", () => {
  const base = "a\nb\nc\nd\n";
  const edits = [
    edit("same.ts", base, "a\nB\nc\nd\n"),
    edit("moved.ts", base, "a\nB\nc\nd\n"),
    edit("clash.ts", base, "a\nB\nc\nd\n"),
  ];
  const files = { "same.ts": base, "moved.ts": "a\nb\nc\nD\n", "clash.ts": "a\nX\nc\nd\n" };
  assert.deepEqual(editsToOpen({ edits }, files), { edits, merged: ["moved.ts"] });
});

test("editsToOpen: a new file is still new; applied and rejected edits are left out", () => {
  const added = edit("new.ts", "", "x");
  const edits = [
    added,
    { ...edit("old.ts", "1", "2"), status: "applied" as const },
    { ...edit("no.ts", "1", "2"), status: "rejected" as const },
  ];
  assert.deepEqual(editsToOpen({ edits }, {}), { edits: [added], merged: [] });
});

test("readRuns: runs as saved, of this workspace, and only what is a run", () => {
  const counts = { calls: 1, retries: 0, input: 90, cached: 0, output: 0, unreported: 1, usd: 0 };
  const figures = {
    models: [{ provider: "grok" as const, model: "grok-4.5", ...counts }],
    ms: 900,
  };
  const saved = [
    run({ id: "a", state: "working", figures }),
    run({ id: "b" }),
    run({ id: "c", workspace: "other" }),
    { junk: true },
  ];
  const read = readRuns(saved, "harbor-api");
  assert.deepEqual(
    read.map((r) => [r.id, r.state]),
    [
      ["a", "working"],
      ["b", "ready"],
    ],
  );
  assert.deepEqual(read[0]!.figures, figures);
  assert.equal(readRuns(saved).length, 3);
  assert.deepEqual(readRuns("nope"), []);
});

test("cutOff: a run that was working when its tab closed says it stopped, and a finished one is left alone", () => {
  const cut = cutOff(run({ state: "checking", finishedAt: undefined }));
  assert.deepEqual([cut.state, cut.cut, typeof cut.finishedAt], ["stopped", true, "number"]);
  assert.match(cut.status, /tab closed/);
  const done = run({ id: "b" });
  assert.equal(cutOff(done), done);
});

test("a tab saves its own runs, and leaves those of other tabs as they saved them", () => {
  const at = (id: string, createdAt: number, over: Partial<BackgroundRun> = {}) =>
    run({ id, createdAt, ...over });
  const saved = [at("theirs", 3, { status: "done there" }), at("mine", 2, { state: "working" })];
  const here = [
    at("new", 4, { state: "working" }),
    at("theirs", 3, { state: "working", elsewhere: true, status: "old" }),
    at("mine", 2),
    // Shown here once, and taken off the board in another tab since.
    at("removed", 1),
  ];
  const kept = runsToSave(saved, here, new Set(["mine", "new"]), new Set());
  assert.deepEqual(
    kept.map((r) => [r.id, r.state, r.status, r.elsewhere]),
    [
      ["new", "working", here[0]!.status, undefined],
      ["theirs", "ready", "done there", undefined],
      ["mine", "ready", here[2]!.status, undefined],
    ],
  );
  // What was discarded here goes, whoever started it.
  assert.deepEqual(
    runsToSave(saved, [here[2]!], new Set(["mine"]), new Set(["theirs"])).map((r) => r.id),
    ["mine"],
  );
});

test("a tab shows the runs of other tabs, and lets go of its own that was discarded in one", () => {
  const live = { state: "working" as const };
  const own = new Set(["mine", "done", "unsaved"]);
  const here = [
    run({ id: "mine", createdAt: 5, ...live }),
    run({ id: "done", createdAt: 4 }),
    run({ id: "unsaved", createdAt: 3 }),
    run({ id: "stale", createdAt: 2 }),
  ];
  const before = [run({ id: "done" }), run({ id: "stale" })];
  const shown = runsToShow(
    [run({ id: "theirs", createdAt: 6, ...live }), run({ id: "opened", createdAt: 1 })],
    here,
    own,
    new Set(["opened"]),
    before,
  );
  assert.deepEqual(
    shown.map((r) => [r.id, r.elsewhere]),
    [
      ["theirs", true],
      ["mine", undefined],
      ["unsaved", undefined],
    ],
  );
  assert.equal(shown[0]!.status, "Working in another tab.");
});

test("readRuns: a run that 0.54.8 did not open, for lines changed since, is one to review", () => {
  const edits = [edit("a.ts", "1", "2")];
  const refused = { ...run({ edits, status: "Run it again." }), conflicts: ["a.ts"] };
  const restored = readRuns([refused])[0]!;
  assert.equal(restored.status, "1 file changed. Checks clear.");
  assert.equal(boardStage(restored), "review");
  assert.equal("conflicts" in restored, false);
});

test("runsToKeep keeps every live run and the latest finished ones", () => {
  const finished = Array.from({ length: KEEP_FINISHED + 3 }, (_, i) =>
    run({ id: `f${i}`, finishedAt: i }),
  );
  const kept = runsToKeep([run({ id: "live", state: "working" }), ...finished]);
  assert.equal(kept.length, KEEP_FINISHED + 1);
  assert.ok(kept.some((r) => r.id === "live"));
  assert.ok(!kept.some((r) => r.id === "f0"), "the oldest finished run goes first");
});

test("editsToOpen keeps a move away from a file, also from one changed since, and drops one already gone", () => {
  const removal = {
    id: "m",
    path: "src/a.ts",
    oldText: "export const a = 1;\n",
    newText: "",
    description: "Move src/a.ts to src/b.ts",
    status: "pending" as const,
    deleted: true,
  };
  const run = { edits: [removal] };
  assert.deepEqual(editsToOpen(run, { "src/a.ts": removal.oldText }).edits, [removal]);
  assert.deepEqual(editsToOpen(run, {}), { edits: [], merged: [] });
  assert.deepEqual(editsToOpen(run, { "src/a.ts": "export const a = 2;\n" }), {
    edits: [removal],
    merged: [],
  });
});

test("background run identity is pinned to a saved project, not a reused workspace name", () => {
  const scoped = run({ projectId: "prj_first" });
  assert.equal(runMatchesWorkspace(scoped, "renamed", "prj_first"), true);
  assert.equal(runMatchesWorkspace(scoped, scoped.workspace, "prj_other"), false);
  assert.equal(runMatchesWorkspace(scoped, scoped.workspace, null), false);
  assert.equal(runMatchesWorkspace(run({ projectId: null }), scoped.workspace, null), true);
  assert.equal(runMatchesWorkspace(run({ projectId: null }), scoped.workspace, "prj_first"), false);
  assert.equal(runMatchesWorkspace(run(), scoped.workspace, null), true);
});

test("reload keeps receipts only for ready, matching project runs and discards malformed or incomplete metadata", () => {
  const receipt = prepareMemoryContext(
    { revision: 0, notes: [] },
    "prj_first",
    "",
    "server",
  ).receipt;
  const receipts = [{ turn: "initial" as const, receipt }];
  const ready = run({ projectId: "prj_first", memoryReceipts: receipts });
  const restored = readRuns([
    ready,
    { ...ready, id: "other", projectId: "prj_other" },
    { ...ready, id: "working", state: "checking" },
    { ...ready, id: "failed", state: "failed" },
    { ...ready, id: "legacy", projectId: undefined },
    {
      ...ready,
      id: "invalid",
      memoryReceipts: [{ turn: "initial", receipt: { ...receipt, private: "text" } }],
    },
  ]);
  assert.deepEqual(restored[0]?.memoryReceipts, receipts);
  assert.ok(restored.slice(1).every((r) => r.memoryReceipts === undefined));
  assert.equal(cutOff(restored[2]!).state, "stopped");
});

test("a local run stays visible through its first save but cannot automatically use the new project's memory", () => {
  const local = run({ projectId: null, workspaceInstanceId: "local-a" });
  assert.equal(runMatchesWorkspace(local, local.workspace, null, "local-a"), true);
  assert.equal(runMatchesWorkspace(local, local.workspace, "prj_saved", "local-a"), true);
  assert.equal(runMatchesWorkspace(local, local.workspace, "prj_other", "local-b"), false);
  assert.equal(runMatchesWorkspace(local, local.workspace, null, "local-b"), false);
  assert.equal(canContinueBackgroundTurn(local, local.workspace, null, "local-a"), true);
  assert.equal(canContinueBackgroundTurn(local, local.workspace, "prj_saved", "local-a"), false);
  const restored = readRuns(JSON.parse(JSON.stringify([local])))[0]!;
  assert.equal(runMatchesWorkspace(restored, local.workspace, "prj_saved", "local-a"), true);
  assert.equal(runMatchesWorkspace(restored, local.workspace, "prj_saved", "local-b"), false);
});
