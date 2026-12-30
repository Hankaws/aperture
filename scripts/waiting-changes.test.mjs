/**
 * A change waits for Apply, and the person sends a follow-up: what each file
 * holds in the end. The editor's own code sends the turns and applies the
 * changes, the server's own code reads the request and runs the agent; only the
 * model and an outside agent are scripted, and nothing leaves this computer. Vite
 * loads the modules, since they use the `@/` alias.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { toast } from "sonner";
import { createServer } from "vite";
import { edits, reads, says, startAgentStandIn, writes } from "./agent-stand-in.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const cacheDir = mkdtempSync(join(tmpdir(), "waiting-changes-"));
const realFetch = globalThis.fetch;
const OUTSIDER = "ag_outsider";

let vite;
/** The app's modules this test calls. */
const app = {};
/** What the model does next: one entry a step, a list of tool calls or the closing words, or a function that gives one. */
let script = [];
/** The requests sent, as the server got them. */
let requests = [];
/** An agent on someone else's server, on a port of this computer. */
let outsider;

const model = async () => {
  let step = script.shift() ?? "Done.";
  // What the person does meanwhile, then the step itself.
  if (typeof step === "function") step = step();
  if (typeof step === "string") return { content: step };
  return {
    content: "",
    tool_calls: step.map(([name, args], i) => ({
      id: `call_${script.length}_${i}`,
      type: "function",
      function: { name, arguments: JSON.stringify(args) },
    })),
  };
};

/** `/api/agent` without the network, the account and the model provider. */
async function answer(body, emit) {
  requests.push(body);
  // As it arrives: only what survives the trip as JSON.
  const input = app.sanitizeAgentInput(JSON.parse(JSON.stringify(body)));
  if ("error" in input) return { ok: false, error: input.error };
  if (input.agentId === OUTSIDER)
    return app.runRemoteAcp({ endpoint: outsider.url, token: null, name: "Outsider" }, input, emit);
  return app.runLoop(
    input,
    { provider: "custom", apiKey: "", base: "http://127.0.0.1:1", model: "scripted" },
    emit,
    undefined,
    { complete: model, completeStreaming: model },
  );
}

async function agentRoute(url, init) {
  if (String(url) === outsider.url) return realFetch(url, init);
  const events = [];
  const result = await answer(JSON.parse(init.body), (event) => events.push(event));
  if (!result.ok) events.push({ type: "error", error: result.error });
  return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}

before(async () => {
  const kept = new Map();
  globalThis.localStorage = {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => kept.set(key, String(value)),
    removeItem: (key) => kept.delete(key),
  };
  globalThis.runInline = ({ data }) => answer(data, () => undefined);
  globalThis.fetch = agentRoute;
  vite = await createServer({
    configFile: false,
    root: ROOT,
    cacheDir,
    logLevel: "error",
    appType: "custom",
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: { "@": join(ROOT, "src") } },
    plugins: [
      {
        name: "no-server-functions",
        load: (id) =>
          id.endsWith("/src/lib/agent/api.ts")
            ? "export const runAgent = (request) => globalThis.runInline(request);"
            : id.endsWith("/src/lib/runner/browser.ts")
              ? "export const runTestsInBrowser = (files) => globalThis.runInTab(files);"
              : undefined,
      },
    ],
  });
  outsider = await startAgentStandIn();
  for (const path of [
    "acp/http",
    "acp/import-patch",
    "agent/background-runner",
    "agent/run",
    "agent/loop",
    "jobs/open-job",
    "jobs/results.server",
    "security/agent-guard.server",
    "security/redact",
    "ui-store",
    "workspace/board",
    "workspace/copies",
    "workspace/edits",
    "workspace/lessons",
    "workspace/store",
    "workspace/verify-id",
  ])
    Object.assign(app, await vite.ssrLoadModule(`/src/lib/${path}.ts`));
  Object.assign(app, await vite.ssrLoadModule("/src/components/ide/summon-bridge.ts"));
});

after(async () => {
  await vite?.close();
  outsider?.close();
  globalThis.fetch = realFetch;
  delete globalThis.localStorage;
  delete globalThis.runInline;
  delete globalThis.runInTab;
  rmSync(cacheDir, { recursive: true, force: true });
});

const ws = () => app.useWorkspace.getState();
const text = (path) => ws().files[path];
/** The rows of the review strip: one a file, on the copy on screen. */
const shown = () => app.editsUnderCheck(ws());
const row = (path) => shown().find((edit) => edit.path === path);
const statuses = (path) =>
  ws()
    .messages.flatMap((message) => message.edits ?? [])
    .filter((edit) => edit.path === path)
    .map((edit) => edit.status);

/** The editor's checks finished, with nothing red. */
function checked() {
  const verificationId = app.verificationId({
    runtime: "browser",
    files: ws().files,
    edits: shown(),
  });
  app.useIdeUi.setState({ checkHint: { state: "clear", verificationId } });
}
const applyOne = (path) => (checked(), ws().applyEdit(row(path)));
const applyAll = () => (checked(), ws().applyAllPending());
/** Undo last, or Undo anyway with the words that were shown. */
const undoLast = (agreed) => ws().undoCheckpoint(ws().checkpoints.at(-1)?.id, agreed);
const revertLast = () => ws().revertCommit(ws().commits.at(-1).id);
/** What is said beside the button before a change goes, and what was said last once something did. */
const drops = () => app.dropNote(ws());
const told = () => toast.getHistory().at(-1)?.description ?? "";
const labels = () => ws().copies.map((copy) => copy.label);

const edit = (path, search, replace) => [
  "propose_edit",
  { path, search, replace, description: `Change ${path}`, confidence: 1 },
];
/** A task of its own, already planned: Plan mode's Build it. */
const build = {
  phase: "build",
  approvedPlan: [{ content: "Make the change", status: "pending", priority: "medium" }],
};
/** One turn in Edit mode, as a typed message sends it. */
async function say(message, steps, opts = { phase: "skip" }, mode = "composer") {
  script = [...steps, "Done."];
  await app.submitAgent(message, mode, null, opts);
  assert.equal(ws().messages.at(-1).content.includes("Agent failed"), false);
}

beforeEach(() => {
  requests = [];
  app.useIdeUi.setState({ checkHint: null });
  app.useWorkspace.setState({
    files: { "notes.txt": "one\ntwo\nthree\n", "other.txt": "other\n" },
    messages: [],
    commits: [],
    checkpoints: [],
    copies: [],
    activeCopyId: null,
    refusals: [],
    kept: [],
  });
});

test("a later change to a file has its own Apply and Reject", async () => {
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  applyOne("notes.txt");
  assert.equal(text("notes.txt"), "ONE\ntwo\nthree\n");

  await say("Raise two", [[edit("notes.txt", "two", "TWO")]]);
  ws().rejectEdit(row("notes.txt").id);
  assert.deepEqual(statuses("notes.txt"), ["applied", "rejected"]);

  await say("Raise three", [[edit("notes.txt", "three", "THREE")]]);
  applyOne("notes.txt");
  assert.equal(text("notes.txt"), "ONE\ntwo\nTHREE\n");
  assert.deepEqual(statuses("notes.txt"), ["applied", "rejected", "applied"]);
});

test("a follow-up's change holds the waiting one, which does not come back once it is applied", async () => {
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  await say("Raise two, and other", [
    [edit("notes.txt", "two", "TWO"), edit("other.txt", "other", "OTHER")],
  ]);
  assert.equal(shown().length, 2);

  applyOne("notes.txt");
  assert.deepEqual(statuses("notes.txt"), ["applied", "applied"]);
  assert.deepEqual(
    shown().map((change) => change.path),
    ["other.txt"],
  );
  // Reverting it offers what waited before.
  assert.equal(revertLast().ok, true);
  assert.deepEqual(statuses("notes.txt"), ["pending", "pending"]);

  applyOne("notes.txt");
  applyAll();
  assert.equal(text("notes.txt"), "ONE\nTWO\nthree\n");
  assert.equal(text("other.txt"), "OTHER\n");
});

test("rejecting a follow-up's change goes back to the one before it", async () => {
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  await say("Raise two", [[edit("notes.txt", "two", "TWO")]]);
  ws().rejectEdit(row("notes.txt").id);
  applyAll();
  assert.equal(text("notes.txt"), "ONE\ntwo\nthree\n");
});

test("a waiting change to a long file stays whole through follow-ups", async () => {
  const lines = Array.from({ length: 1500 }, (_, i) => `line ${i + 1}, long enough to count`);
  const long = `${lines.join("\n")}\n`;
  assert.ok(long.length > 40_000);
  app.useWorkspace.setState({ files: { "long.txt": long, "other.txt": "other\n" } });

  await say("Raise line 1", [[edit("long.txt", "line 1,", "LINE 1,")]]);
  await say("Another file", [[edit("other.txt", "other", "OTHER")]]);
  await say("Raise line 1500", [[edit("long.txt", "line 1500,", "LINE 1500,")]]);
  applyAll();
  assert.equal(
    text("long.txt"),
    long.replace("line 1,", "LINE 1,").replace("line 1500,", "LINE 1500,"),
  );
  assert.equal(text("other.txt"), "OTHER\n");
});

test("a follow-up works on every waiting change, not on the first eight", async () => {
  const names = Array.from({ length: 12 }, (_, i) => `f${i + 1}.txt`);
  app.useWorkspace.setState({
    files: Object.fromEntries(names.map((name) => [name, "a\nb\nc\n"])),
  });
  await say("Raise a everywhere", [names.map((name) => edit(name, "a", "A"))]);
  await say("And c in the last", [[edit("f12.txt", "c", "C")]]);
  assert.equal(requests.at(-1).pendingEdits.length, 12);
  applyAll();
  assert.equal(text("f12.txt"), "A\nb\nC\n");
  assert.equal(text("f1.txt"), "A\nb\nc\n");
});

test("each file is sent once, however many follow-ups changed it", async () => {
  for (const [from, to] of [
    ["one", "ONE"],
    ["two", "TWO"],
    ["three", "THREE"],
  ])
    await say(`Raise ${from}`, [[edit("notes.txt", from, to)]]);
  await say("Which files changed?", []);
  assert.deepEqual(
    requests.at(-1).pendingEdits.map((sent) => [sent.path, sent.oldText, sent.newText]),
    [["notes.txt", "one\ntwo\nthree\n", "ONE\nTWO\nTHREE\n"]],
  );
  // Nothing new was said about it, so the last change is still the one that waits.
  assert.deepEqual(statuses("notes.txt"), ["pending", "pending", "pending"]);
  applyAll();
  assert.equal(text("notes.txt"), "ONE\nTWO\nTHREE\n");
});

test("messages sent within one millisecond keep their own changes", async (t) => {
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  await say("Raise two", [[edit("notes.txt", "two", "TWO")]]);
  const ids = ws().messages.map((message) => message.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(statuses("notes.txt"), ["pending", "pending"]);
  applyAll();
  assert.equal(text("notes.txt"), "ONE\nTWO\nthree\n");
});

test("a broken change that a follow-up repaired can be applied", async () => {
  app.useWorkspace.setState({ files: { "src/a.ts": "export const a = 1;\n" } });
  await say("Make it an object", [[edit("src/a.ts", "1", "{ b: 1")]]);
  applyAll();
  assert.equal(text("src/a.ts"), "export const a = 1;\n", "a change that does not parse is held");
  await say("Fix it", [[edit("src/a.ts", "{ b: 1", "{ b: 1 }")]]);
  applyAll();
  assert.equal(text("src/a.ts"), "export const a = { b: 1 };\n");
});

test("a review's note is on the change that is shown, and an answered one does not hold up Apply", async () => {
  const review = { phase: "skip", role: "review" };
  const note = (words) => [
    ["note_diff", { path: "notes.txt", text: words, bug: true, confidence: 1, excerpt: "ONE" }],
  ];
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  await say("Review", [note("First note.")], { ...review, pendingEdits: shown() });
  assert.deepEqual(
    row("notes.txt").notes?.map((left) => left.text),
    ["First note."],
  );
  applyAll();
  assert.deepEqual(statuses("notes.txt"), ["pending"], "an open note holds up Apply");

  await say("Answer the note", [[edit("notes.txt", "ONE", "One")]]);
  await say("Review again", [note("Second note.")], { ...review, pendingEdits: shown() });
  assert.deepEqual(
    row("notes.txt").notes?.map((left) => left.text),
    ["Second note."],
  );
  await say("Answer that too", [[edit("notes.txt", "One", "1")]]);
  applyAll();
  assert.equal(text("notes.txt"), "1\ntwo\nthree\n");
});

test("a follow-up stays on the copy it was sent from", async () => {
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  await say("A task of its own", [[edit("other.txt", "other", "OTHER")]], build);
  const second = ws().activeCopyId;
  await say("Add a file to it", [[edit("new.txt", "", "new\n")]]);
  assert.deepEqual(
    shown().map((change) => change.path),
    ["other.txt", "new.txt"],
  );

  // On the first copy again: the change it is sent goes back there, whatever is newer.
  const first = ws().copies.find((copy) => copy.id !== second).id;
  ws().setActiveCopy(first);
  await say("Fix it", [[edit("notes.txt", "two", "TWO")]], {
    phase: "skip",
    automatic: true,
    pendingEdits: shown(),
  });
  assert.equal(row("notes.txt").copyId, first);

  ws().setActiveCopy(second);
  applyAll();
  assert.equal(text("new.txt"), "new\n");
  assert.equal(text("other.txt"), "OTHER\n");
  assert.equal(text("notes.txt"), "one\ntwo\nthree\n");
});

test("a copy decided long ago does not take a later follow-up", async () => {
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  await say("A task of its own", [[edit("other.txt", "other", "OTHER")]], build);
  applyAll();
  ws().rejectAllPending();
  await say("Two files", [[edit("notes.txt", "one", "ONE"), edit("other.txt", "OTHER", "Other")]]);
  await say("Fix one of them", [[edit("notes.txt", "two", "TWO")]], {
    phase: "skip",
    pendingEdits: shown(),
  });
  applyAll();
  assert.equal(text("notes.txt"), "ONE\nTWO\nthree\n");
  assert.equal(text("other.txt"), "Other\n");
});

test("applying one task's change leaves another's waiting, and that still goes in after it", async () => {
  const second = {
    "in another file": [edit("other.txt", "other", "OTHER"), "ONE\ntwo\nthree\n", "OTHER\n"],
    "on other lines": [edit("notes.txt", "three", "THREE"), "ONE\ntwo\nTHREE\n", "other\n"],
  };
  for (const [where, [change, notes, other]] of Object.entries(second)) {
    fresh({ "notes.txt": "one\ntwo\nthree\n", "other.txt": "other\n" });
    await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
    await say("A task of its own", [[change]], build);
    assert.equal(drops(), null, where);
    assert.equal(applyAll(), true);
    assert.equal(told(), "“Raise one” still waits, and is shown now.");
    assert.equal(row("notes.txt").newText.startsWith("ONE\n"), true, where);
    // The checks were for the other change: this one waits for its own.
    assert.equal(ws().applyAllPending(), false);
    assert.equal(applyAll(), true);
    assert.deepEqual([text("notes.txt"), text("other.txt")], [notes, other], where);
  }
});

test("a change to the very lines that are applied goes, by name, and comes back with Undo and Revert", async () => {
  const back = {
    undone: () => undoLast(),
    reverted: () => revertLast(),
    "undone after a reload": () => (reload(), undoLast()),
  };
  for (const [how, takeBack] of Object.entries(back)) {
    fresh({ "notes.txt": "one\ntwo\nthree\n" });
    await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
    await say("Spell one out", [[edit("notes.txt", "one", "uno")]], build);
    assert.equal(drops(), "Drops “Raise one”, which changes the same lines");
    applyAll();
    assert.deepEqual(statuses("notes.txt"), ["rejected", "applied"]);
    assert.equal(told(), "Dropped “Raise one”: Undo brings it back.");
    assert.equal(takeBack().ok, true, how);
    assert.deepEqual(statuses("notes.txt"), ["pending", "pending"], how);
    // The one that was applied is on screen again, and the other can still be the one to keep.
    assert.equal(row("notes.txt").newText, "uno\ntwo\nthree\n");
    ws().setActiveCopy(ws().copies[0].id);
    assert.equal(drops(), "Drops “Spell one out”, which changes the same lines");
    applyAll();
    assert.equal(text("notes.txt"), "ONE\ntwo\nthree\n", how);
  }
});

test("undoing a change brings back what went with it, not what went with an earlier one", async () => {
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  await say("Spell one out", [[edit("notes.txt", "one", "uno")]], build);
  applyAll();
  await say("Raise the other", [[edit("other.txt", "other", "OTHER")]]);
  applyAll();
  undoLast();
  assert.deepEqual(statuses("other.txt"), ["pending"]);
  assert.deepEqual(statuses("notes.txt"), ["rejected", "applied"]);
  undoLast();
  assert.deepEqual(statuses("notes.txt"), ["pending", "pending"]);
});

test("a change with more than the lines that are applied goes on waiting, and the person picks", async () => {
  const picked = {};
  for (const keep of ["mine", "change"]) {
    fresh({ "notes.txt": "one\ntwo\nthree\n" });
    await say("Raise two lines", [
      [edit("notes.txt", "one", "ONE"), edit("notes.txt", "three", "THREE")],
    ]);
    await say("Spell one out", [[edit("notes.txt", "one", "uno")]], build);
    assert.equal(drops(), null);
    applyAll();
    assert.match(row("notes.txt").clash.text, /^also changed at line 1 /);
    assert.equal(applyAll(), false);
    ws().settleClash(row("notes.txt").id, keep);
    assert.equal(applyAll(), true);
    picked[keep] = text("notes.txt");
  }
  assert.deepEqual(picked, { mine: "uno\ntwo\nTHREE\n", change: "ONE\ntwo\nTHREE\n" });
});

test("applying one file decides about other copies once it is the last of its change", async () => {
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  await say("Raise three", [[edit("notes.txt", "three", "THREE")]], build);
  await say(
    "Spell both out",
    [[edit("notes.txt", "one", "uno"), edit("other.txt", "other", "otro")]],
    build,
  );
  // The app's own note on the change is none of its files.
  const { id, edits: made, copyId } = ws().messages.at(-1);
  const lesson = { id: "lesson", path: app.LESSONS_PATH, oldText: "", newText: "- Spell it.\n" };
  ws().patchMessage(id, {
    edits: [...made, { ...lesson, description: "Remember this", status: "pending", copyId }],
  });
  applyOne("other.txt");
  assert.deepEqual(statuses("notes.txt"), ["pending", "pending", "pending"]);
  applyOne("notes.txt");
  assert.deepEqual(statuses("notes.txt"), ["rejected", "pending", "applied"]);
  assert.deepEqual(statuses(app.LESSONS_PATH), ["pending"]);
});

test("a change that waits keeps its name, however many tasks came after it", async () => {
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  for (let i = 1; i <= 8; i += 1) {
    await say(`Task ${i}`, [[edit("other.txt", i === 1 ? "other" : `${i - 1}`, `${i}`)]], build);
    applyAll();
  }
  reload();
  assert.equal(text("other.txt"), "8\n");
  assert.deepEqual(labels(), ["Raise one", ...[3, 4, 5, 6, 7, 8].map((i) => `Task ${i}`)]);
  applyAll();
  assert.equal(text("notes.txt"), "ONE\ntwo\nthree\n");
});

test("a value hidden from the agent is still there after follow-ups, and after an edit by hand", async () => {
  const file = (name) => `password: "correct-horse-battery"\nname: ${name}\ncolor: red\n`;
  app.useWorkspace.setState({ files: { "app.yml": file("one") } });
  await say("Rename", [[edit("app.yml", "name: one", "name: two")]]);
  assert.equal(JSON.stringify(row("app.yml")).includes("[redacted"), false);
  // Typed into the file while the change waits.
  app.useWorkspace.setState({ files: { "app.yml": `${file("one")}size: 1\n` } });
  await say("Recolor", [[edit("app.yml", "color: red", "color: blue")]]);
  assert.equal(row("app.yml").oldText, `${file("one")}size: 1\n`);
  assert.equal(row("app.yml").newText, `${file("two").replace("red", "blue")}size: 1\n`);
});

let jobs = 0;
/** The agents a background job can go to: a built-in one, and one on someone else's server. */
const AGENTS = ["builtin:claude-code", OUTSIDER];
/** Queues a job as Composer does, with what waits now. `finish` runs it, and gives its record as the server keeps it. */
function queue(instruction, agent, ...change) {
  const sent = app.agentPayload(instruction, "composer", null, agent, { phase: "skip" });
  const input = app.sanitizeAgentInput(JSON.parse(JSON.stringify(sent)));
  const { projectId } = ws();
  return async () => {
    script = [[edit(...change)], "Done."];
    outsider.will(() => [edits(`/${change[0]}`, ...change.slice(1))]);
    const done = await answer(sent, () => undefined);
    const kept = { text: done.text, edits: app.jobEdits(done.edits, input) };
    const job = { id: `job_${(jobs += 1)}`, instruction, status: "done", projectId, ...kept };
    return JSON.parse(JSON.stringify(job));
  };
}
const asked = () => shown().filter((change) => change.clash).length;
const fresh = (files) =>
  app.useWorkspace.setState({ files, messages: [], copies: [], activeCopyId: null });

test("a background job's change to a file with a hidden value keeps it, whatever became of the one that waited", async () => {
  const file = (name, color) =>
    `password: "correct-horse-battery"\nname: ${name}\ncolor: ${color}\n`;
  const decided = {
    "still waits": [() => undefined, "two"],
    "was applied": [() => applyOne("app.yml"), "two"],
    "was rejected": [() => ws().rejectEdit(row("app.yml").id), "one"],
  };
  // As Composer queues it, with the change that waits: for the built-in Claude Code, Codex or
  // OpenCode, and for an agent on someone else's server.
  for (const agent of AGENTS)
    for (const [fate, [decide, name]] of Object.entries(decided)) {
      fresh({ "app.yml": file("one", "red") });
      await say("Rename", [[edit("app.yml", "name: one", "name: two")]]);
      const finish = queue("Recolor", agent, "app.yml", "color: red", "color: blue");
      decide();
      app.openJobInComposer(await finish());
      const { newText, notes } = row("app.yml");
      const why = `${agent}: the change ${fate}`;
      assert.equal(newText, file(name, "blue"), why);
      assert.equal(notes?.length ?? 0, 0, why);
    }
});

test("a finished job and the change that waits both end up in the file, whichever came first", async () => {
  const again = ["notes.txt", "ONE", "ONE!"];
  const waits = () => say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  for (const agent of AGENTS) {
    const opened = async (what, finish, text) => {
      app.openJobInComposer(await finish());
      const why = `${agent}: ${what}`;
      assert.equal(asked(), 0, why);
      assert.deepEqual(ws().copies, [], why);
      applyAll();
      assert.equal(ws().files["notes.txt"], text, why);
      fresh({ "notes.txt": "one\ntwo\nthree\n" });
    };

    let finish = queue("Raise three", agent, "notes.txt", "three", "THREE");
    await waits();
    await opened("the change was made after the job began", finish, "ONE\ntwo\nTHREE\n");

    await waits();
    finish = queue("Louder", agent, ...again);
    await opened("the job went on from the change", finish, "ONE!\ntwo\nthree\n");

    await waits();
    finish = queue("Louder", agent, ...again);
    await say("Raise two", [[edit("notes.txt", "two", "TWO")]]);
    await opened("and so did a follow-up", finish, "ONE!\nTWO\nthree\n");

    await waits();
    finish = queue("Louder", agent, ...again);
    applyAll();
    await opened("the change was applied meanwhile", finish, "ONE!\ntwo\nthree\n");

    await waits();
    finish = queue("Raise three", agent, "notes.txt", "three", "THREE");
    ws().rejectAllPending();
    await opened("the change was rejected meanwhile", finish, "one\ntwo\nTHREE\n");

    await waits();
    type("notes.txt", "three", "three, typed");
    finish = queue("Louder", agent, "notes.txt", "three, typed", "THREE, TYPED");
    await opened("the job went on from what was typed since", finish, "ONE\ntwo\nTHREE, TYPED\n");
  }
});

test("a job that came back with the waiting change to another file does not bring that one again", async () => {
  for (const agent of AGENTS)
    for (const decide of [applyAll, () => ws().rejectAllPending()]) {
      fresh({ "notes.txt": "one\n", "other.txt": "other\n" });
      await say("Raise other", [[edit("other.txt", "other", "OTHER")]]);
      const finish = queue("Raise one", agent, "notes.txt", "one", "ONE");
      decide();
      app.openJobInComposer(await finish());
      assert.deepEqual(
        shown().map((change) => change.path),
        ["notes.txt"],
      );
    }
});

test("a job that changed the lines the waiting change did is a copy of its own, and the person keeps one", async () => {
  const both = async () => {
    fresh({ "notes.txt": "one\ntwo\nthree\n" });
    const finish = queue("Spell one out", "builtin:claude-code", "notes.txt", "one", "uno");
    await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
    app.openJobInComposer(await finish());
    assert.deepEqual(labels(), ["Raise one", "Spell one out"]);
  };
  await both();
  assert.equal(row("notes.txt").newText, "uno\ntwo\nthree\n");
  applyAll();
  assert.equal(text("notes.txt"), "uno\ntwo\nthree\n");
  assert.deepEqual(statuses("notes.txt"), ["rejected", "applied"]);

  await both();
  ws().setActiveCopy(ws().copies[0].id);
  applyAll();
  assert.equal(text("notes.txt"), "ONE\ntwo\nthree\n");
  assert.deepEqual(statuses("notes.txt"), ["applied", "rejected"]);
});

test("on a copy of its own a job has the change it was given only while that waits", async () => {
  const decided = {
    waits: () => undefined,
    applied: applyAll,
    rejected: () => ws().rejectAllPending(),
  };
  const opened = {};
  for (const [fate, decide] of Object.entries(decided)) {
    fresh({ "notes.txt": "one\ntwo\nthree\n" });
    await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
    const finish = queue("Raise two", AGENTS[0], "notes.txt", "two", "TWO");
    const louder = queue("Louder", AGENTS[0], "notes.txt", "ONE", "ONE!");
    decide();
    const [one] = text("notes.txt").split("\n");
    const waiting = row("notes.txt") ? "ONE" : one;
    await say("Spell both", [[edit("notes.txt", waiting, "uno"), edit("notes.txt", "two", "due")]]);
    app.openJobInComposer(await finish());
    opened[fate] = [row("notes.txt").newText, asked()];
    app.openJobInComposer(await louder());
    opened[fate].push(row("notes.txt").newText, asked());
    // Named after the task whose change waits.
    const first = fate === "waits" ? "Raise one" : "Spell both";
    assert.deepEqual(labels(), [first, "Raise two", "Louder"]);
  }
  assert.deepEqual(opened, {
    waits: ["ONE\nTWO\nthree\n", 0, "ONE!\ntwo\nthree\n", 0],
    applied: ["ONE\nTWO\nthree\n", 0, "ONE!\ntwo\nthree\n", 0],
    // The line it went on from is not in the file, so the person is asked.
    rejected: ["one\nTWO\nthree\n", 0, "ONE!\ntwo\nthree\n", 1],
  });
});

test("what is asked about the waiting change is still asked with a job's on top", async () => {
  await say("Raise two lines", [
    [edit("notes.txt", "one", "ONE"), edit("notes.txt", "two", "TWO")],
  ]);
  type("notes.txt", "one", "one, typed");
  const finish = queue("Raise three", AGENTS[0], "notes.txt", "three", "THREE");
  app.openJobInComposer(await finish());
  assert.match(row("notes.txt").clash.text, /^also changed at line 1 /);
  assert.deepEqual(ws().copies, []);
  ws().settleClash(row("notes.txt").id, "mine");
  applyAll();
  assert.equal(text("notes.txt"), "one, typed\nTWO\nTHREE\n");
});

test("a patch goes on top of the change that waits, and is a copy of its own where it cannot", async () => {
  const patch = (from, to) =>
    `--- a/notes.txt\n+++ b/notes.txt\n@@ -${from === "one" ? 1 : 3} +${from === "one" ? 1 : 3} @@\n-${from}\n+${to}\n`;
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  assert.equal(app.importPatch(patch("three", "THREE")), true);
  assert.equal(told(), "");
  assert.equal(row("notes.txt").newText, "ONE\ntwo\nTHREE\n");
  assert.deepEqual(ws().copies, []);
  assert.equal(app.importPatch(patch("one", "uno")), true);
  assert.equal(told(), "On its own copy, next to what already waits.");
  assert.equal(row("notes.txt").newText, "uno\ntwo\nthree\n");
  assert.deepEqual(labels(), ["Raise one", "Patch to notes.txt"]);
  ws().setActiveCopy(ws().copies[0].id);
  applyAll();
  assert.equal(text("notes.txt"), "ONE\ntwo\nTHREE\n");
  // No message in the chat asked for a job's change: it is called by its task all the same.
  fresh({ "notes.txt": "one\ntwo\nthree\n" });
  app.openJobInComposer(await queue("Shout one", AGENTS[0], "notes.txt", "one", "ONE")());
  app.importPatch(patch("one", "uno"));
  assert.deepEqual(labels(), ["Shout one", "Patch to notes.txt"]);
});

test("nothing is opened beside a change the agent is still making", async () => {
  const finish = queue("Raise three", "builtin:claude-code", "notes.txt", "three", "THREE");
  const job = await finish();
  const tried = () => {
    assert.equal(app.openJobInComposer(job), false);
    assert.equal(
      app.importPatch("--- a/other.txt\n+++ b/other.txt\n@@ -1 +1 @@\n-other\n+x\n"),
      false,
    );
    return [edit("notes.txt", "one", "ONE")];
  };
  await say("Raise one", [tried]);
  assert.equal(ws().messages.length, 2);
  assert.equal(app.openJobInComposer(job), true);
  assert.equal(app.openJobInComposer(job), true);
  assert.equal(ws().messages.length, 3);
  applyAll();
  assert.equal(text("notes.txt"), "ONE\ntwo\nTHREE\n");
});

/** A background run in this tab, to its end. */
async function runInBackground(instruction, ...steps) {
  script = [...steps, "Done."];
  assert.equal(app.startBackgroundRun(instruction, "hosted"), null);
  const { id } = app.useBackgroundRuns.getState().runs[0];
  const run = () => app.useBackgroundRuns.getState().runs.find((each) => each.id === id);
  while (!["ready", "failed", "stopped"].includes(run().state)) await new Promise(setImmediate);
  assert.equal(run().state, "ready", run().status);
  return run();
}

test("a background run opens where the person changed the same lines, and they pick", async () => {
  const outcome = {};
  for (const keep of ["mine", "change"]) {
    fresh({ "notes.txt": "one\ntwo\nthree\n" });
    const run = await runInBackground("Raise both", [
      edit("notes.txt", "one", "ONE"),
      edit("notes.txt", "three", "THREE"),
    ]);
    type("notes.txt", "one", "one, typed");
    assert.deepEqual(app.openBackgroundRun(run.id), { ok: true, merged: [], ownCopy: false });
    assert.match(row("notes.txt").clash.text, /^also changed at line 1 /);
    ws().settleClash(row("notes.txt").id, keep);
    applyAll();
    outcome[keep] = text("notes.txt");
  }
  assert.deepEqual(outcome, {
    mine: "one, typed\ntwo\nTHREE\n",
    change: "ONE\ntwo\nTHREE\n",
  });
});

test("a background run opens onto what was typed beside its change, with the change that waits", async () => {
  fresh({ "notes.txt": "one\ntwo\nthree\n", "gone.txt": "gone\n" });
  const run = await runInBackground("Raise one", [
    edit("notes.txt", "one", "ONE"),
    ["delete_file", { path: "gone.txt", description: "Remove gone.txt", confidence: 1 }],
  ]);
  assert.deepEqual(
    run.edits.map((change) => change.path),
    ["notes.txt", "gone.txt"],
  );
  type("notes.txt", "three", "three, typed");
  ws().deleteFile("gone.txt");
  await say("Raise two", [[edit("notes.txt", "two", "TWO")]]);
  assert.deepEqual(app.openBackgroundRun(run.id), {
    ok: true,
    merged: ["notes.txt"],
    ownCopy: false,
  });
  assert.match(ws().messages.at(-1).content, /Carried onto your newer notes\.txt\.$/);
  assert.deepEqual(
    shown().map((change) => [change.path, change.newText]),
    [["notes.txt", "ONE\nTWO\nthree, typed\n"]],
  );
  assert.deepEqual(ws().copies, []);
  // Two runs on the board all the same, each with its own part of the change.
  const runs = app.boardRuns(ws().messages, null).map((each) => [each.title, each.stage]);
  assert.deepEqual(runs, [
    ["Raise one", "review"],
    ["Raise two", "review"],
  ]);
});

test("a background run that set the lines of the waiting change is a copy of its own", async () => {
  fresh({ "notes.txt": "one\ntwo\nthree\n" });
  const spell = await runInBackground("Spell one out", [edit("notes.txt", "one", "uno")]);
  const three = await runInBackground("Raise three", [edit("notes.txt", "three", "THREE")]);
  const nothing = await runInBackground("Look around");
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  assert.equal(app.openBackgroundRun(spell.id).ownCopy, true);
  assert.equal(row("notes.txt").newText, "uno\ntwo\nthree\n");
  // With two to choose from it cannot be told which one a third belongs to.
  assert.equal(app.openBackgroundRun(three.id).ownCopy, true);
  assert.equal(app.openBackgroundRun(nothing.id).ownCopy, false);
  assert.deepEqual(labels(), ["Raise one", "Spell one out", "Raise three"]);
  assert.equal(row("notes.txt").newText, "one\ntwo\nTHREE\n");
  assert.equal(drops(), null);
  applyAll();
  assert.equal(drops(), "Drops “Raise one”, which changes the same lines");
  applyAll();
  assert.equal(text("notes.txt"), "uno\ntwo\nTHREE\n");
  assert.deepEqual(shown(), []);
});

test("of a Best of 3 one answer is kept, whatever the others changed", async () => {
  const attempts = async () => {
    script = [
      [edit("notes.txt", "one", "ONE")],
      [edit("other.txt", "other", "OTHER")],
      [edit("notes.txt", "three", "THREE")],
      "Done.",
      "Done.",
      "Done.",
    ];
    assert.equal(app.startBestOf("Raise something", "hosted"), null);
    const runs = () => app.useBackgroundRuns.getState().runs.filter((run) => run.group);
    while (!runs().every((run) => run.state === "ready")) await new Promise(setImmediate);
    return runs().sort((a, b) => a.group.index - b.group.index);
  };
  const [first, second, third] = await attempts();
  const finish = queue("Raise two", AGENTS[0], "notes.txt", "two", "TWO");
  // The first one to be opened is one to choose from already, though nothing else waits yet.
  assert.equal(app.openBackgroundRun(first.id).ownCopy, false);
  assert.deepEqual(labels(), ["Attempt 1 · Raise something"]);
  // So a job that has nothing to do with it does not join it, to be dropped with it.
  app.openJobInComposer(await finish());
  assert.equal(app.openBackgroundRun(second.id).ownCopy, true);
  assert.equal(app.openBackgroundRun(third.id).ownCopy, true);
  assert.equal(drops(), "Drops “Attempt 1 · Raise something” and “Attempt 2 · Raise something”");
  ws().setActiveCopy(ws().copies[2].id);
  applyAll();
  assert.deepEqual([text("notes.txt"), text("other.txt")], ["one\ntwo\nthree\n", "OTHER\n"]);
  assert.equal(told().endsWith("“Raise two” still waits, and is shown now."), true, told());
  applyAll();
  assert.equal(text("notes.txt"), "one\nTWO\nthree\n");
  assert.deepEqual(shown(), []);
});

test("a background run's change is checked and opened with the values hidden from the agent", async () => {
  const config = (color) =>
    `export const password = "correct-horse-battery";\nexport const color = "${color}";\n`;
  const tested = [];
  globalThis.runInTab = (files) => {
    tested.push(files["config.js"]);
    return { kind: "done", passed: true, output: "ok", detail: "", pass: 1, fail: 0 };
  };
  fresh({
    "package.json": JSON.stringify({ scripts: { test: "node --test" } }),
    "config.test.js": 'import { test } from "node:test";\ntest("reads", () => {});\n',
    "config.js": config("red"),
  });
  const run = await runInBackground("Recolor", [edit("config.js", '"red"', '"blue"')]);
  assert.deepEqual(tested, [config("blue")]);
  assert.deepEqual(app.openBackgroundRun(run.id), { ok: true, merged: [], ownCopy: false });
  applyAll();
  assert.equal(text("config.js"), config("blue"));
});

test("what 0.54.8 finished is on the agent's copy of the files, and opens on the real ones", async () => {
  const config = (color) => `password: "correct-horse-battery"\ncolor: ${color}\n`;
  const recolor = ["app.yml", "color: red", "color: blue"];
  const asKept = ({ edits: [made] }) => {
    const hide = (content) => app.redactSecrets(content, made.path);
    assert.match(hide(made.oldText), /\[redacted\]/);
    return [{ ...made, oldText: hide(made.oldText), newText: hide(made.newText) }];
  };
  fresh({ "app.yml": config("red") });
  const job = await queue("Recolor", AGENTS[0], ...recolor)();
  app.openJobInComposer({ ...job, edits: asKept(job) });
  assert.equal(row("app.yml").newText, config("blue"));
  assert.equal(row("app.yml").carried, undefined);

  fresh({ "app.yml": config("red") });
  const run = await runInBackground("Recolor", [edit(...recolor)]);
  app.useBackgroundRuns.setState({ runs: [{ ...run, edits: asKept(run) }] });
  assert.deepEqual(app.openBackgroundRun(run.id), { ok: true, merged: [], ownCopy: false });
  assert.equal(row("app.yml").newText, config("blue"));
});

test("an outside agent's follow-up knows what was said and what waits, and is one change with it", async () => {
  const file = `password: "correct-horse-battery"\nname: one\ncolor: red\n`;
  app.useWorkspace.setState({ files: { "app.yml": file } });
  const tell = async (message, ...steps) => {
    outsider.will(() => steps);
    await app.submitAgent(message, "composer", null, { phase: "skip", agentId: OUTSIDER });
    const { params } = outsider.calls.find((call) => call.method === "session/prompt");
    assert.equal(JSON.stringify(outsider.calls).includes("correct-horse"), false);
    return params.prompt.map(({ text }) => text);
  };
  const asked = "Rename it. It logs in with password: correct-horse-battery";
  await tell(asked, edits("/app.yml", "name: one", "name: two"), says("It is two now."));

  let read;
  const prompt = await tell(
    "Now blue",
    reads("/app.yml", (got) => {
      read = got;
      return [
        writes("/app.yml", got.replace("color: red", "color: blue"), () => undefined),
        writes("/new.txt", "new\n", () => undefined),
      ];
    }),
    says("And blue."),
  );
  assert.equal(prompt[0], "Now blue");
  assert.match(
    prompt[1],
    /\n> Rename it\. .* password: \[redacted\]\n\nThe answer:\n> It is two now\.$/,
  );
  assert.match(prompt[2], /^Changed already, .*: app\.yml$/m);
  assert.equal(read, `password: "[redacted]"\nname: two\ncolor: red\n`);
  const both = file.replace("one", "two").replace("red", "blue");
  assert.deepEqual([row("app.yml").oldText, row("app.yml").newText], [file, both]);

  // Rejecting it brings back the first change, which can still be applied on its own.
  ws().rejectEdit(row("app.yml").id);
  applyOne("app.yml");
  assert.equal(text("app.yml"), file.replace("one", "two"));
  // What is applied is no longer said to wait, and a rejected change is not in the files.
  const [, , list] = await tell("Now green", edits("/app.yml", "color: red", "color: green"));
  assert.match(list, /^Changed already, .*: new\.txt$/m);
  applyAll();
  assert.equal(text("app.yml"), file.replace("one", "two").replace("red", "green"));
  assert.equal(text("new.txt"), "new\n");
});

test("an outside agent is told what is selected, for as long as the open file has it", async () => {
  const file = `password: "correct-horse-battery"\nname: one\ncolor: red\n`;
  app.useWorkspace.setState({ files: { "app.yml": file, "notes.txt": "one\n" }, messages: [] });
  ws().openFile("app.yml");
  const last = async (message, ...steps) => {
    outsider.will(() => steps);
    await app.submitAgent(message, "composer", null, { phase: "skip", agentId: OUTSIDER });
    const { params } = outsider.calls.find((call) => call.method === "session/prompt");
    assert.equal(JSON.stringify(outsider.calls).includes("correct-horse"), false);
    return params.prompt.at(-1).text.trim();
  };
  const select = (text, line, empty = false) =>
    ws().setSelection({ path: "app.yml", text, fromLine: line, toLine: line, empty });

  select("red", 3);
  assert.equal(
    await last("Another color", edits("/app.yml", "color: red", "color: blue")),
    "Selected in the editor: line 3 of app.yml\n> red",
  );
  // The change waits, and the editor still shows the line as it is.
  assert.equal(
    await last("Darker"),
    "Selected in the editor: line 3 of app.yml, as it was before the change that waits\n> red",
  );
  // A password picked without its name, or a part of one, is told as the agent's files have it.
  for (const picked of ["correct-horse-battery", "horse-bat"]) {
    select(picked, 1);
    assert.match(
      await last("Longer"),
      /^Selected in the editor: line 1 of app\.yml, as .* waits\n> \[redacted\]$/,
    );
  }

  // Nothing is selected: the cursor stands in a line, that line is not there any more, or another file is open.
  // The last it hears is then about the files, and what is hidden in them.
  const nothing = /^\[redacted\] in a file stands for /;
  select("name: one", 2, true);
  assert.match(await last("Go on"), nothing);
  select("color: red", 3);
  applyAll();
  assert.match(await last("Go on"), nothing);
  select("one", 2);
  ws().openFile("notes.txt");
  assert.match(await last("Go on"), nothing);
});

test("an outside agent works on the file as typed, with your lines where both changed the same", async () => {
  const typed = { three: "ONE\ntwo\nthree, typed\n", one: "one, typed\ntwo\nthree\n" };
  for (const [word, given] of Object.entries(typed)) {
    app.useWorkspace.setState({ files: { "notes.txt": "one\ntwo\nthree\n" }, messages: [] });
    const tell = (message, ...steps) => {
      outsider.will(() => steps);
      return app.submitAgent(message, "composer", null, { phase: "skip", agentId: OUTSIDER });
    };
    await tell("Raise one", edits("/notes.txt", "one", "ONE"));
    type("notes.txt", word, `${word}, typed`);
    let read;
    const raise = reads("/notes.txt", (got) => {
      read = got;
      return [writes("/notes.txt", got.replace("two", "TWO"), () => undefined)];
    });
    await tell("Raise two", raise);
    assert.equal(read, given);
    assert.equal(row("notes.txt").clash, undefined);
    applyAll();
    assert.equal(text("notes.txt"), given.replace("two", "TWO"));
  }
});

test("an inline edit on a waiting change is one change from the applied text", async () => {
  const file = `password: "correct-horse-battery"\nname: one\ncolor: red\n`;
  app.useWorkspace.setState({ files: { "app.yml": file } });
  await say("Rename", [[edit("app.yml", "name: one", "name: two")]]);
  app.useWorkspace.setState({
    selection: { path: "app.yml", text: "color: red", fromLine: 3, toLine: 3 },
  });
  await say("Make it blue", ["color: blue"], undefined, "inline");
  assert.equal(row("app.yml").oldText, file);
  assert.equal(row("app.yml").newText, file.replace("one", "two").replace("red", "blue"));
  applyOne("app.yml");
  assert.equal(shown().length, 0);
  assert.equal(text("app.yml"), file.replace("one", "two").replace("red", "blue"));
});

/** Typed into the editor: `from` in the file becomes `to`. */
const type = (path, from, to) => ws().writeFile(path, text(path).replace(from, to));

test("what was typed while a change waited stays when the change is applied, and when that is undone", async () => {
  const both = [[edit("notes.txt", "one", "ONE"), edit("other.txt", "other", "OTHER")]];
  const apply = {
    all: applyAll,
    "one file at a time": () => (applyOne("notes.txt"), applyOne("other.txt")),
  };
  for (const [how, applied] of Object.entries(apply)) {
    app.useWorkspace.setState({
      files: { "notes.txt": "one\ntwo\nthree\n", "other.txt": "other\n" },
      messages: [],
      commits: [],
      checkpoints: [],
    });
    await say("Raise both", both);
    type("notes.txt", "three", "three, typed");
    assert.equal(row("notes.txt").newText, "ONE\ntwo\nthree, typed\n", how);
    applied();
    assert.equal(text("notes.txt"), "ONE\ntwo\nthree, typed\n", how);
    assert.equal(text("other.txt"), "OTHER\n", how);
    assert.equal(shown().length, 0, how);

    undoLast();
    assert.equal(text("notes.txt"), "one\ntwo\nthree, typed\n", how);
  }
});

test("what was typed while the agent worked stays", async () => {
  const typed = () => {
    type("notes.txt", "three", "three, typed");
    return [edit("notes.txt", "one", "ONE")];
  };
  await say("Raise one", [typed]);
  applyAll();
  assert.equal(text("notes.txt"), "ONE\ntwo\nthree, typed\n");
});

test("a follow-up works on the file as typed, and what it leaves alone still waits once", async () => {
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  type("notes.txt", "three", "three, typed");
  let most = 0;
  const watch = () => (most = Math.max(most, statuses("notes.txt").length));
  const stop = app.useWorkspace.subscribe(watch);
  await say("Another file", [[edit("other.txt", "other", "OTHER")]]);
  stop();
  assert.equal(most, 1, "nor twice while the reply is written");
  assert.deepEqual(
    requests.at(-1).pendingEdits.map((sent) => [sent.oldText, sent.newText]),
    [["one\ntwo\nthree, typed\n", "ONE\ntwo\nthree, typed\n"]],
  );
  assert.equal(requests.at(-1).userMove?.includes("typed over") ?? false, false);
  assert.deepEqual(ws().refusals, [], "typing beside a change does not turn it down");
  assert.deepEqual(statuses("notes.txt"), ["pending"]);

  // The agent sees what was typed, and changes it.
  await say("Raise three", [[edit("notes.txt", "three, typed", "THREE, typed")]]);
  type("notes.txt", "two", "two, typed later");
  applyAll();
  assert.equal(text("notes.txt"), "ONE\ntwo, typed later\nTHREE, typed\n");
});

test("a change decided while a follow-up runs does not come back with the reply", async () => {
  for (const [fate, decide] of [
    ["applied", applyAll],
    ["rejected", () => ws().rejectEdit(row("notes.txt").id)],
  ]) {
    app.useWorkspace.setState({
      files: { "notes.txt": "one\ntwo\nthree\n", "other.txt": "other\n" },
      messages: [],
    });
    await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
    await say("Another file", [
      () => {
        decide();
        return [edit("other.txt", "other", "OTHER")];
      },
    ]);
    assert.deepEqual(statuses("notes.txt"), [fate]);
    assert.deepEqual(
      shown().map((change) => change.path),
      ["other.txt"],
    );
  }
});

test("where both changed the same line, Apply waits until one is picked, and the rest stays either way", async () => {
  for (const [keep, line] of [
    ["mine", "two, typed"],
    ["change", "TWO"],
  ]) {
    app.useWorkspace.setState({
      files: { "notes.txt": "one\ntwo\nthree\nfour\n" },
      messages: [],
      refusals: [],
    });
    await say("Raise two and four", [
      [edit("notes.txt", "two", "TWO"), edit("notes.txt", "four", "FOUR")],
    ]);
    type("notes.txt", "two", "two, typed");
    type("notes.txt", "one", "one, typed");
    assert.match(row("notes.txt").clash.text, /also changed at line 2 while/);
    const { id } = row("notes.txt");
    applyAll();
    applyOne("notes.txt");
    ws().clearPendingNotes(id);
    applyAll();
    assert.equal(text("notes.txt"), "one, typed\ntwo, typed\nthree\nfour\n", "nothing is guessed");
    assert.deepEqual(statuses("notes.txt"), ["pending"]);

    ws().settleClash(id, keep);
    assert.equal(row("notes.txt").clash, undefined);
    applyAll();
    assert.equal(text("notes.txt"), `one, typed\n${line}\nthree\nFOUR\n`, keep);
    assert.equal(ws().refusals.length, keep === "mine" ? 1 : 0);
  }
});

test("keeping your lines ends a change they leave nothing of, and those it was built on", async () => {
  await say("Raise two", [[edit("notes.txt", "two", "TWO")]]);
  await say("Shout it", [[edit("notes.txt", "TWO", "TWO!")]]);
  type("notes.txt", "two", "two, typed");
  ws().settleClash(row("notes.txt").id, "mine");
  assert.deepEqual(statuses("notes.txt"), ["rejected", "rejected"]);
  assert.equal(shown().length, 0);
  assert.equal(text("notes.txt"), "one\ntwo, typed\nthree\n");
});

test("a follow-up is sent your lines where both changed the same, and its change holds them", async () => {
  await say("Raise one and two", [
    [edit("notes.txt", "one", "ONE"), edit("notes.txt", "two", "TWO")],
  ]);
  type("notes.txt", "two", "two, typed");
  await say("Another file", [[edit("other.txt", "other", "OTHER")]]);
  assert.deepEqual(
    requests.at(-1).pendingEdits.map((sent) => sent.newText),
    ["ONE\ntwo, typed\nthree\n"],
  );
  assert.match(requests.at(-1).userMove, /typed over the staged diff in notes\.txt/);
  assert.ok(row("notes.txt").clash, "nobody picked yet");

  // Send back and the review hand over what is on screen, where the change's lines are shown.
  for (const role of [undefined, "review"]) {
    await say("Look at this", [], { phase: "skip", role, pendingEdits: shown() });
    assert.deepEqual(
      requests.at(-1).pendingEdits.map((sent) => sent.newText),
      ["ONE\ntwo, typed\nthree\n", "OTHER\n"],
    );
    assert.ok(row("notes.txt").clash, "nobody picked yet");
  }

  await say("Raise three", [[edit("notes.txt", "three", "THREE")]]);
  assert.equal(row("notes.txt").clash, undefined);
  applyAll();
  assert.equal(text("notes.txt"), "ONE\ntwo, typed\nTHREE\n");
});

test("dropping one part of a change keeps what was typed, and waits for an open choice", async () => {
  const nine = "1\n2\n3\n4\n5\n6\n7\n8\n9\n";
  app.useWorkspace.setState({ files: { "nine.txt": nine } });
  await say("Raise some", [
    [edit("nine.txt", "2", "two"), edit("nine.txt", "5", "five"), edit("nine.txt", "8", "eight")],
  ]);
  type("nine.txt", "1\n", "typed\n1\n");
  // In the file as it is now: 5 is on line 6.
  ws().dropHunkAt(row("nine.txt").id, 6);
  assert.equal(row("nine.txt").newText, "typed\n1\ntwo\n3\n4\n5\n6\n7\neight\n9\n");
  // What was typed is not part of the change now: taken out again, it stays out.
  type("nine.txt", "typed\n", "");
  assert.equal(row("nine.txt").newText, "1\ntwo\n3\n4\n5\n6\n7\neight\n9\n");
  type("nine.txt", "1\n", "typed\n1\n");

  type("nine.txt", "8", "8, typed");
  const { id } = row("nine.txt");
  ws().dropHunkAt(id, 3);
  assert.match(row("nine.txt").newText, /two/);
  ws().settleClash(id, "change");
  // The change's own line is one part of it now, and dropping that gives yours back.
  assert.match(row("nine.txt").newText, /eight/);
  ws().dropHunkAt(id, 9);
  applyAll();
  assert.equal(text("nine.txt"), "typed\n1\ntwo\n3\n4\n5\n6\n7\n8, typed\n9\n");
});

test("a change that writes over a hidden value says so, and the rest of it can still be applied", async () => {
  const secret = "password: correct-horse-battery";
  const file = `${secret}\nname: one\ncolor: red\nshape: round\nsize: 1\n`;
  app.useWorkspace.setState({ files: { "app.yml": file } });
  await say("Name them again", [
    [
      edit("app.yml", "password: [redacted]", "pass_word: [redacted]"),
      edit("app.yml", "color: red", "secret: [redacted]"),
      edit("app.yml", "size: 1", "size: 2"),
    ],
  ]);
  const said = () => row("app.yml").notes.map((note) => note.excerpt);
  assert.equal(
    row("app.yml").clash.text,
    "has a value hidden from the agent at line 1, and this change writes over it",
  );
  assert.deepEqual(said(), ["pass_word: [redacted]"]);

  // The person keeps the line with the password. Another one of the change still writes [redacted].
  const { id } = row("app.yml");
  ws().settleClash(id, "mine");
  assert.equal(row("app.yml").clash, undefined);
  assert.deepEqual(said(), ["secret: [redacted]"]);
  assert.equal(applyAll(), false);
  ws().dropHunkAt(id, 3);
  assert.deepEqual(said(), []);
  applyAll();
  assert.equal(text("app.yml"), file.replace("size: 1", "size: 2"));
});

test("what is found on pressing Apply does not come back once it was read and dismissed", async () => {
  app.useWorkspace.setState({
    files: { "page.html": "<p>one</p>\n", "data.json": '{ "a": 1 }\n' },
  });
  await say("Raise it", [[edit("data.json", '"a": 1', '"a": ')]]);
  assert.equal(applyAll(), false);
  const [note, ...more] = row("data.json").notes;
  assert.equal(more.length, 0);
  ws().dismissNote(row("data.json").id, note.id);
  applyAll();
  assert.equal(text("data.json"), '{ "a":  }\n');
});

test("a file removed while a change to it waited is not brought back unasked, nor a changed one removed", async () => {
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  ws().deleteFile("notes.txt");
  assert.match(row("notes.txt").clash.text, /was removed/);
  applyAll();
  assert.equal(text("notes.txt"), undefined);
  ws().settleClash(row("notes.txt").id, "mine");
  assert.equal(shown().length, 0);

  const removal = { id: "gone", path: "other.txt", oldText: "other\n", newText: "", deleted: true };
  const waits = { ...removal, description: "Remove it", status: "pending" };
  ws().addMessage({ id: "a_1", role: "assistant", content: "", createdAt: 1, edits: [waits] });
  type("other.txt", "other", "other, typed");
  assert.match(row("other.txt").clash.text, /its removal waited/);
  applyAll();
  assert.equal(text("other.txt"), "other, typed\n");
  ws().settleClash("gone", "change");
  applyAll();
  assert.equal(text("other.txt"), undefined);
});

const move = (from, to) => ["move_file", { from, to, confidence: 1 }];
const MOVED = "docs/notes.txt";

test("what was typed in a file while its move waited is in the file at its new place, and back after Undo", async () => {
  await say("Tidy up", [[move("notes.txt", MOVED), edit(MOVED, "one", "ONE")]]);
  type("notes.txt", "three", "three, typed");
  assert.equal(shown().filter((change) => change.clash).length, 0);
  // Neither half goes on its own: the file would be gone, or in both places.
  applyOne("notes.txt");
  applyOne(MOVED);
  assert.deepEqual([text("notes.txt"), text(MOVED)], ["one\ntwo\nthree, typed\n", undefined]);

  reload();
  type("notes.txt", "two", "two, typed after a reload");
  applyAll();
  const typed = "\ntwo, typed after a reload\nthree, typed\n";
  assert.deepEqual([text("notes.txt"), text(MOVED)], [undefined, `ONE${typed}`]);
  assert.equal(shown().length, 0);

  undoLast();
  assert.deepEqual([text("notes.txt"), text(MOVED)], [`one${typed}`, undefined]);
  applyAll();
  assert.deepEqual([text("notes.txt"), text(MOVED)], [undefined, `ONE${typed}`]);
});

test("a move that changed the typed line asks once, and the file ends up in one place either way", async () => {
  for (const [keep, line] of [
    ["mine", "one, typed"],
    ["change", "ONE"],
  ]) {
    fresh({ "notes.txt": "one\ntwo\nthree\n" });
    await say("Tidy up", [[move("notes.txt", MOVED), edit(MOVED, "one", "ONE")]]);
    type("notes.txt", "one", "one, typed");
    type("notes.txt", "three", "three, typed");
    applyAll();
    assert.equal(text("notes.txt"), "one, typed\ntwo\nthree, typed\n", "nothing is guessed");
    assert.deepEqual(
      shown().flatMap((change) => (change.clash ? change.path : [])),
      [MOVED],
    );
    ws().settleClash(row(MOVED).id, keep);
    assert.equal(asked(), 0);
    applyAll();
    assert.deepEqual([text("notes.txt"), text(MOVED)], [undefined, `${line}\ntwo\nthree, typed\n`]);
  }
});

test("a follow-up on a move that waits keeps what was typed before it and after it", async () => {
  await say("Tidy up", [[move("notes.txt", MOVED)]]);
  type("notes.txt", "one", "one, typed");
  await say("Raise two", [[edit(MOVED, "two", "TWO")]]);
  type("notes.txt", "three", "three, typed later");
  assert.equal(asked(), 0);
  applyAll();
  assert.deepEqual(
    [text("notes.txt"), text(MOVED)],
    [undefined, "one, typed\nTWO\nthree, typed later\n"],
  );
});

const remove = (path) => ["delete_file", { path, confidence: 1 }];
const START = { "notes.txt": "one\ntwo\nthree\n", "other.txt": "other\n" };

test("what a follow-up takes back waits no more, and is not in the files after Apply", async () => {
  const { "notes.txt": notes, "other.txt": other } = START;
  const draft = edit("draft.txt", "", "draft\n");
  const cases = {
    "a new file removed": [[draft, edit("other.txt", "other", "OTHER")], [remove("draft.txt")]],
    "a new file renamed": [[draft], [move("draft.txt", "final.txt")]],
    "a moved file moved on": [[move("notes.txt", "a.txt")], [move("a.txt", "b.txt")]],
    "a moved file moved back": [[move("notes.txt", "a.txt")], [move("a.txt", "notes.txt")]],
    "a changed line as it was": [
      [edit("notes.txt", "one", "ONE")],
      [edit("notes.txt", "ONE", "one")],
    ],
    "a removed file made again": [[remove("notes.txt")], [edit("notes.txt", "", notes)]],
  };
  const after = {
    "a new file removed": { "notes.txt": notes, "other.txt": "OTHER\n" },
    "a new file renamed": { ...START, "final.txt": "draft\n" },
    "a moved file moved on": { "other.txt": other, "b.txt": notes },
  };
  for (const [what, [first, next]] of Object.entries(cases)) {
    fresh(START);
    await say("First", [first]);
    await say("Then", [next]);
    assert.match(ws().messages.at(-1).content, /Taken back: /, what);
    // Nothing is left to apply where all of it was taken back.
    assert.equal(shown().length > 0, what in after, what);
    applyAll();
    assert.deepEqual(ws().files, after[what] ?? START, what);
    assert.equal(shown().length, 0, what);
  }
});

test("a file moved away and back with a change is that change, and goes in on its own", async () => {
  await say("Move it", [[move("notes.txt", "a.txt")]]);
  await say("Leave it there", [[move("a.txt", "notes.txt"), edit("notes.txt", "one", "ONE")]]);
  assert.equal(row("notes.txt").movedFrom, undefined);
  applyOne("notes.txt");
  assert.deepEqual(ws().files, { ...START, "notes.txt": "ONE\ntwo\nthree\n" });
  assert.equal(shown().length, 0);
});

test("a change that several follow-ups made is taken back whole, and typed lines stay", async () => {
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  await say("Raise two", [[edit("notes.txt", "two", "TWO")]]);
  type("notes.txt", "three", "three, typed");
  await say("Never mind", [[edit("notes.txt", "ONE\nTWO", "one\ntwo")]]);
  assert.equal(shown().length, 0);
  assert.equal(text("notes.txt"), "one\ntwo\nthree, typed\n");
  // And a value hidden from the agent does not make it a change.
  fresh({ "app.yml": 'password: "correct-horse-battery"\nname: one\n' });
  await say("Rename", [[edit("app.yml", "name: one", "name: two")]]);
  await say("Never mind", [[edit("app.yml", "name: two", "name: one")]]);
  assert.match(ws().messages.at(-1).content, /Taken back: app\.yml/);
  assert.equal(shown().length, 0);
});

test("a change applied while the agent takes it back is undone by the reply's own change", async () => {
  for (const [first, back] of [
    [edit("draft.txt", "", "draft\n"), remove("draft.txt")],
    [edit("notes.txt", "one", "ONE"), edit("notes.txt", "ONE", "one")],
    [remove("notes.txt"), edit("notes.txt", "", START["notes.txt"])],
  ]) {
    fresh(START);
    await say("First", [[first]]);
    await say("Never mind", [() => (applyAll(), [back])]);
    assert.equal(shown().length, 1);
    assert.equal(asked(), 0);
    applyAll();
    assert.deepEqual(ws().files, START);
  }
  // One that was rejected meanwhile has nothing left to take back.
  await say("First", [[edit("notes.txt", "one", "ONE")]]);
  await say("Never mind", [() => (ws().rejectAllPending(), [edit("notes.txt", "ONE", "one")])]);
  assert.equal(shown().length, 0);
});

test("an outside agent and a background job take back what waits too", async () => {
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  outsider.will(() => [edits("/notes.txt", "ONE", "one"), says("Back as it was.")]);
  await app.submitAgent("Never mind", "composer", null, { phase: "skip", agentId: OUTSIDER });
  assert.equal(shown().length, 0);

  for (const agent of AGENTS) {
    fresh(START);
    await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
    let finish = queue("Never mind", agent, "notes.txt", "ONE", "one");
    app.openJobInComposer(await finish());
    assert.equal(shown().length, 0, agent);
    assert.deepEqual(ws().copies, [], agent);

    // Applied before the job was opened, it is a change back.
    await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
    finish = queue("Never mind", agent, "notes.txt", "ONE", "one");
    applyAll();
    app.openJobInComposer(await finish());
    applyAll();
    assert.deepEqual(ws().files, START, agent);
  }
});

test("a background run whose repair removes its new file and puts a line back has neither", async () => {
  const broken = edit("data.json", "", '{"a": ');
  const run = await runInBackground(
    "Raise both",
    [broken, edit("notes.txt", "one", "ONE"), edit("other.txt", "other", "OTHER")],
    // Told in the same turn that a check is red, and changes nothing yet.
    "Done.",
    [remove("data.json"), edit("notes.txt", "ONE", "one")],
  );
  assert.equal(run.fixed, true);
  assert.deepEqual(
    run.edits.map((change) => change.path),
    ["other.txt"],
  );
});

test("moving or removing a file with a hidden value asks nothing when nobody changed it", async () => {
  const file = 'password: "correct-horse-battery"\nname: one\n';
  fresh({ "app.yml": file, "old.yml": file });
  const removal = ["delete_file", { path: "old.yml", confidence: 1 }];
  await say("Tidy up", [[move("app.yml", "config/app.yml"), removal]]);
  assert.equal(asked(), 0);
  type("app.yml", "name: one", "name: typed");
  // A follow-up that changes the moved file is on its copy with the value hidden.
  await say("Add a size", [[edit("config/app.yml", "name: typed\n", "name: typed\nsize: 1\n")]]);
  assert.equal(JSON.stringify(shown()).includes("[redacted"), false);
  applyAll();
  assert.deepEqual(ws().files, {
    "config/app.yml": `${file.replace("one", "typed")}size: 1\n`,
  });
});

test("a change made on an applied one that was undone holds both, whatever was typed between", async () => {
  const back = { undo: undoLast, revert: revertLast };
  for (const [how, undone] of Object.entries(back)) {
    app.useWorkspace.setState({
      files: { "notes.txt": "one\ntwo\nthree\n" },
      messages: [],
      commits: [],
      checkpoints: [],
    });
    await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
    applyAll();
    type("notes.txt", "two", "two, typed");
    await say("Raise three", [[edit("notes.txt", "three", "THREE")]]);
    // The first is out of the file and waits again, and so does the second.
    assert.equal(undone().ok, true, how);
    assert.equal(text("notes.txt"), "one\ntwo, typed\nthree\n", how);
    assert.deepEqual(statuses("notes.txt"), ["pending", "pending"], how);
    applyAll();
    assert.equal(text("notes.txt"), "ONE\ntwo, typed\nTHREE\n", how);
  }
});

test("undoing a change applied for the second time keeps what was typed while it waited again", async () => {
  await say("Raise both", [[edit("notes.txt", "one", "ONE"), edit("other.txt", "other", "OTHER")]]);
  applyAll();
  undoLast();
  type("notes.txt", "three", "three, typed");
  applyAll();
  assert.equal(text("notes.txt"), "ONE\ntwo\nthree, typed\n");
  undoLast();
  assert.equal(text("notes.txt"), "one\ntwo\nthree, typed\n");
});

test("undoing the one file that was applied leaves those that still wait as they were typed", async () => {
  const notes = "one\ntwo\nthree\n";
  app.useWorkspace.setState({ files: { "notes.txt": notes, "other.txt": "other\nlast\n" } });
  await say("Raise both", [[edit("notes.txt", "one", "ONE"), edit("other.txt", "other", "OTHER")]]);
  applyOne("notes.txt");
  type("other.txt", "last", "last, typed");
  undoLast();
  assert.equal(text("notes.txt"), notes);
  assert.equal(text("other.txt"), "other\nlast, typed\n");
  assert.equal(shown().length, 2);

  // Applied one after the other: each file is given back as it was before its own Apply.
  applyOne("notes.txt");
  type("other.txt", "typed", "typed more");
  applyOne("other.txt");
  assert.equal(text("other.txt"), "OTHER\nlast, typed more\n");
  assert.equal(ws().checkpoints.length, 1);
  undoLast();
  assert.equal(text("notes.txt"), notes);
  assert.equal(text("other.txt"), "other\nlast, typed more\n");
  assert.equal(undoLast(), null);
});

test("a checkpoint from 0.54.7 also holds the files that waited: what was typed there stays", async () => {
  await say("Raise both", [[edit("notes.txt", "one", "ONE"), edit("other.txt", "other", "OTHER")]]);
  applyOne("notes.txt");
  const [{ left: _, before, ...step }] = ws().checkpoints;
  const all = { ...before, "other.txt": "other\n" };
  app.useWorkspace.setState({ checkpoints: [{ ...step, before: all }] });
  type("other.txt", "other\n", "other\ntyped\n");
  applyOne("other.txt");
  undoLast();
  assert.equal(text("notes.txt"), "one\ntwo\nthree\n");
  assert.equal(text("other.txt"), "other\ntyped\n");
});

test("undoing one reply leaves the files another one changed, applied with it", async () => {
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  await say("Another file", [[edit("other.txt", "other", "OTHER")]]);
  applyAll();
  ws().undoCheckpoint(ws().messages.find((message) => message.checkpointId).checkpointId);
  assert.equal(text("notes.txt"), "one\ntwo\nthree\n");
  assert.equal(text("other.txt"), "OTHER\n");
});

test("what was typed since a change was applied stays when it is undone, or reverted", async () => {
  for (const [how, undone] of Object.entries({ undo: undoLast, revert: revertLast })) {
    app.useWorkspace.setState({
      files: { "notes.txt": "one\ntwo\nthree\n", "other.txt": "other\n" },
      messages: [],
      commits: [],
      checkpoints: [],
    });
    await say("Raise both", [
      [edit("notes.txt", "one", "ONE"), edit("other.txt", "other", "OTHER")],
    ]);
    applyAll();
    type("notes.txt", "three\n", "three, typed\nfour\n");
    const { ok, newer } = undone();
    assert.deepEqual([ok, newer], [true, ["notes.txt"]], how);
    assert.equal(text("notes.txt"), "one\ntwo\nthree, typed\nfour\n", how);
    assert.equal(text("other.txt"), "other\n", how);
    // Taken back once, by either of them, it is in no list any more.
    assert.deepEqual([ws().checkpoints, ws().commits], [[], []], how);
    applyAll();
    assert.equal(text("notes.txt"), "ONE\ntwo\nthree, typed\nfour\n", how);
    assert.equal(text("other.txt"), "OTHER\n", how);
  }
});

test("nothing is undone while something newer is in the way, until the person agrees to that", async () => {
  await say("Raise both", [[edit("notes.txt", "one", "ONE"), edit("other.txt", "other", "OTHER")]]);
  applyAll();
  type("notes.txt", "ONE", "ONE, typed");
  const { files, messages } = ws();
  const asked = undoLast();
  assert.deepEqual(asked, {
    ok: false,
    label: "Raise both",
    inTheWay: "notes.txt was changed again at line 1, and that would be lost.",
  });
  const refused = revertLast();
  assert.equal(refused.ok, false);
  assert.match(refused.error, /^notes\.txt was changed again at line 1, .* or keep the commit\.$/);
  assert.equal(ws().files, files);
  assert.equal(ws().messages, messages);
  assert.equal(ws().checkpoints.length, 1);

  // Something else is in the way by now: what was agreed to is not that.
  ws().deleteFile("notes.txt");
  const again = undoLast(asked.inTheWay);
  assert.equal(again.inTheWay, "notes.txt was removed since, and would come back.");
  assert.equal(text("notes.txt"), undefined);
  assert.equal(undoLast(again.inTheWay).ok, true);
  assert.equal(text("notes.txt"), "one\ntwo\nthree\n");
  assert.equal(text("other.txt"), "other\n");
});

test("a removal undone over a file made again waits as a removal", () => {
  const removal = { id: "gone", path: "other.txt", oldText: "other\n", newText: "", deleted: true };
  const waits = { ...removal, description: "Remove it", status: "pending" };
  ws().addMessage({ id: "a_1", role: "assistant", content: "", createdAt: 1, edits: [waits] });
  applyAll();
  ws().writeFile("other.txt", "made again\n");
  const asked = undoLast();
  assert.equal(asked.inTheWay, "other.txt was made again since, and would be replaced.");
  assert.equal(undoLast(asked.inTheWay).ok, true);
  assert.equal(text("other.txt"), "other\n");
  assert.deepEqual([row("other.txt").deleted, row("other.txt").newText], [true, ""]);
  applyAll();
  assert.equal(text("other.txt"), undefined);
});

test("an earlier run is undone under a later one, and both come back with Apply", async () => {
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  applyAll();
  await say("Raise three", [[edit("notes.txt", "three", "THREE")]]);
  applyAll();
  const [first] = ws().checkpoints;
  assert.equal(ws().undoCheckpoint(first.id).ok, true);
  assert.equal(text("notes.txt"), "one\ntwo\nTHREE\n");
  assert.deepEqual(statuses("notes.txt"), ["pending", "applied"]);
  // Once is enough: pressed again, there is nothing of it left.
  assert.equal(ws().undoCheckpoint(first.id), null);

  undoLast();
  assert.equal(text("notes.txt"), "one\ntwo\nthree\n");
  assert.deepEqual(statuses("notes.txt"), ["pending", "pending"]);
  applyAll();
  assert.equal(text("notes.txt"), "ONE\ntwo\nTHREE\n");
});

test("two replies applied as one change are undone as one, from either of them", async () => {
  for (const which of [0, 1]) {
    app.useWorkspace.setState({
      files: { "notes.txt": "one\ntwo\nthree\n", "other.txt": "other\n" },
      messages: [],
      commits: [],
      checkpoints: [],
    });
    await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
    await say("Raise two, and other", [
      [edit("notes.txt", "two", "TWO"), edit("other.txt", "other", "OTHER")],
    ]);
    applyAll();
    assert.equal(ws().undoCheckpoint(ws().checkpoints[which].id).ok, true);
    assert.equal(text("notes.txt"), "one\ntwo\nthree\n");
    assert.deepEqual(statuses("notes.txt"), ["pending", "pending"]);
    // The other file is the second reply's alone.
    assert.deepEqual(statuses("other.txt"), [which ? "pending" : "applied"]);
    assert.equal(ws().checkpoints.length, which ? 0 : 1);
    assert.deepEqual(
      ws().commits.map((commit) => commit.paths),
      which ? [] : [["other.txt"]],
    );
    applyAll();
    assert.equal(text("notes.txt"), "ONE\nTWO\nthree\n");
    assert.equal(text("other.txt"), "OTHER\n");
  }
});

test("what was applied last is undone first, also when its reply had a file applied before", async () => {
  await say("Raise both", [[edit("notes.txt", "one", "ONE"), edit("other.txt", "other", "OTHER")]]);
  applyOne("notes.txt");
  ws().changeFiles(["more.txt"], "Make more.txt", () => ws().writeFile("more.txt", "more\n"));
  applyOne("other.txt");
  assert.equal(undoLast().label, "Raise both");
  assert.equal(undoLast().label, "Make more.txt");
  assert.deepEqual(ws().files, { "notes.txt": "one\ntwo\nthree\n", "other.txt": "other\n" });
});

test("several writes of one step are undone together, without what was typed between them", () => {
  const paint = (into, from, to) =>
    ws().changeFiles(["notes.txt"], "Paint", () => type("notes.txt", from, to), { into });
  const id = paint(undefined, "one", "red");
  type("notes.txt", "three", "three, typed");
  assert.equal(paint(id, "red", "blue"), id);
  assert.equal(ws().checkpoints.length, 1);
  assert.deepEqual(undoLast(), { ok: true, label: "Paint", newer: ["notes.txt"] });
  assert.equal(text("notes.txt"), "one\ntwo\nthree, typed\n");
  // Undone meanwhile: the next write starts a step of its own.
  assert.notEqual(paint(id, "one", "green"), id);
  undoLast();
  assert.equal(text("notes.txt"), "one\ntwo\nthree, typed\n");
});

/** The page reloads: what this browser saved is all there is. */
function reload() {
  globalThis.window = globalThis;
  globalThis.location = new URL("http://localhost/app");
  try {
    app.flushWorkspacePersist();
    app.useWorkspace.setState({ files: {}, messages: [], checkpoints: [], commits: [] });
    ws().hydrate();
  } finally {
    delete globalThis.window;
    delete globalThis.location;
  }
}

test("after a reload Undo still tells what was typed since, and the change waits again", async () => {
  await say("Raise both", [[edit("notes.txt", "one", "ONE"), edit("other.txt", "other", "OTHER")]]);
  applyAll();
  // Another commit since: the saved copy has none of the first one's texts in its messages.
  await say("Raise two", [[edit("notes.txt", "two", "TWO")]]);
  applyAll();
  type("notes.txt", "three", "three, typed");
  const [first] = ws().checkpoints;
  reload();
  // One more copy of every file in each step would fill the browser's storage.
  const { checkpoints, commits } = JSON.parse(localStorage.getItem("aperture-workspace-v2"));
  const saved = [...checkpoints, ...commits].flatMap(({ left }) => Object.values(left));
  assert.deepEqual([saved.length, saved.filter((left) => typeof left === "string")], [6, []]);
  assert.equal(ws().messages.find((m) => m.checkpointId === first.id).edits[0].trimmed, true);
  assert.deepEqual(ws().undoCheckpoint(first.id).newer, ["notes.txt"]);
  assert.equal(text("notes.txt"), "one\nTWO\nthree, typed\n");
  assert.equal(text("other.txt"), "other\n");
  assert.equal(revertLast().ok, true);
  assert.equal(text("notes.txt"), "one\ntwo\nthree, typed\n");
  applyAll();
  assert.equal(text("notes.txt"), "ONE\nTWO\nthree, typed\n");
  assert.equal(text("other.txt"), "OTHER\n");

  // The same for Revert, with a file nobody had typed in before the reload.
  reload();
  type("other.txt", "OTHER\n", "OTHER\ntyped\n");
  assert.deepEqual(revertLast().newer, ["other.txt"]);
  assert.equal(text("notes.txt"), "one\ntwo\nthree, typed\n");
  assert.equal(text("other.txt"), "other\ntyped\n");
});

const said = () => ws().messages.map((message) => message.content);

test("clearing the chat leaves the run whose change still waits, until that is applied", async () => {
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  applyAll();
  await say("Raise two", [[edit("notes.txt", "two", "TWO")]]);
  await say("And three", [[edit("notes.txt", "three", "THREE")]]);
  await say("What is in there?", [], {}, "chat");
  const run = ws().messages.slice(2, 6);
  ws().clearChat();
  assert.deepEqual(ws().messages, run);
  applyAll();
  assert.equal(text("notes.txt"), "ONE\nTWO\nTHREE\n");
  ws().clearChat();
  assert.deepEqual(ws().messages, []);
});

test("clearing the chat while the agent works leaves that run", async () => {
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  applyAll();
  await say("Raise two", [() => (ws().clearChat(), [edit("notes.txt", "two", "TWO")])]);
  assert.equal(ws().messages.length, 2);
  assert.equal(said()[0], "Raise two");
  applyAll();
  assert.equal(text("notes.txt"), "ONE\nTWO\nthree\n");
});

test("a change that waits is still there after a reload, however long the chat grew since", async () => {
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  for (let i = 1; i <= 21; i += 1) await say(`Question ${i}`, [], {}, "chat");
  reload();
  assert.deepEqual(said().slice(0, 4), ["Raise one", said()[1], "Question 2", "Done."]);
  assert.equal(said().length, 42);
  applyAll();
  assert.equal(text("notes.txt"), "ONE\ntwo\nthree\n");
  // Nothing waits in it any more: it goes with the other old ones.
  reload();
  assert.equal(said()[0], "Question 2");
});

test("the bot follows the change it handed over, and no other that waits", async () => {
  const card = () => app.composerOf(ws(), app.useIdeUi.getState(), "Raise other");
  const seen = () => [card().staged, card().aside];
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  await say("Raise two", [[edit("notes.txt", "two", "TWO")]], build);
  assert.deepEqual(seen(), [[], false]);

  // It joins what is on screen, as anything typed does.
  await say("Raise other", [[edit("other.txt", "other", "OTHER")]]);
  assert.deepEqual(seen(), [["notes.txt", "other.txt"], false]);
  const its = ws().activeCopyId;
  ws().setActiveCopy(app.openCopyIds(ws().messages.flatMap((m) => m.edits ?? []))[0]);
  assert.deepEqual(seen(), [[], true]);

  // Once it is applied, the one that goes on waiting is not taken for it.
  ws().setActiveCopy(its);
  applyAll();
  assert.deepEqual(
    shown().map((change) => change.path),
    ["notes.txt"],
  );
  assert.deepEqual(seen(), [[], false]);
  await say("Raise three", [[edit("notes.txt", "three", "THREE")]]);
  assert.deepEqual(seen(), [[], false]);

  // What the editor sends itself, a test's result say, goes on with the same task.
  await say("Raise other", []);
  await say("Test result: passed", [[edit("other.txt", "OTHER", "Other")]], {
    phase: "skip",
    automatic: true,
  });
  assert.deepEqual(seen(), [["notes.txt", "other.txt"], false]);
});

test("the bot knows a change it handed over was applied, undone or discarded in Composer", async () => {
  const card = () => app.composerOf(ws(), app.useIdeUi.getState(), "Raise other");
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  applyAll();
  await say("Raise other", []);
  assert.equal(card().ended, null, "it made no change");
  await say("Raise other", [[edit("other.txt", "other", "OTHER")]]);
  assert.equal(card().ended, null, "it waits");
  applyAll();
  assert.equal(card().ended, "applied");
  await say("What is next?", [], {}, "chat");
  assert.equal(card().ended, "applied", "whatever was said since");
  undoLast();
  assert.deepEqual([card().ended, card().staged], [null, ["other.txt"]]);
  ws().rejectAllPending();
  assert.equal(card().ended, "discarded");
});

test("the bot says what applying its change drops, and only of its change", async () => {
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  await say("Raise it so", [[edit("notes.txt", "one", "Eins")]], build);
  const card = (task) => app.composerOf(ws(), app.useIdeUi.getState(), task);
  assert.equal(card("Raise it so").drops, "Drops “Raise one”, which changes the same lines");
  assert.equal(card("Raise one").drops, null);
  // The same words twice: the later one is meant.
  await say("Raise it so", [[edit("notes.txt", "one", "Un")]], build);
  assert.deepEqual(card("Raise it so").staged, ["notes.txt"]);
  assert.equal(shown()[0].newText, "Un\ntwo\nthree\n");
});

test("a test run in the browser gets the files as typed, with the change", async () => {
  const runs = [];
  globalThis.runInTab = (files) => {
    runs.push(files["notes.txt"]);
    return { kind: "done", passed: true, output: "ok", detail: "", pass: 1, fail: 0 };
  };
  app.useWorkspace.setState({
    files: {
      "package.json": JSON.stringify({ scripts: { test: "node --test" } }),
      "notes.test.js": 'import { test } from "node:test";\ntest("reads", () => {});\n',
      "notes.txt": "one\ntwo\nthree\n",
    },
  });
  const typed = () => {
    type("notes.txt", "three", "three, typed");
    return [edit("notes.txt", "one", "ONE"), ["run_script", { script: "test" }]];
  };
  await say("Raise one and test it", [typed]);
  assert.deepEqual(runs, ["ONE\ntwo\nthree, typed\n"]);
});

test("lessons the app writes itself never hold up a change", async () => {
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  const { id } = ws().messages.at(-1);
  const lesson = {
    id: "lesson",
    path: app.LESSONS_PATH,
    oldText: "",
    newText: app.upsertLesson("", "check", "down", "Run the tests first."),
    description: "Remember this",
    status: "pending",
  };
  ws().patchMessage(id, { edits: [...ws().messages.at(-1).edits, lesson] });
  ws().recordLesson(id, "up", "Keep it short like this.");
  assert.equal(
    shown().find((change) => change.clash),
    undefined,
  );
  applyAll();
  assert.equal(text("notes.txt"), "ONE\ntwo\nthree\n");
  const lessons = app.lessonsForPrompt(text(app.LESSONS_PATH));
  assert.match(lessons, /Run the tests first/);
  assert.match(lessons, /Keep it short like this/);
});

test("a change applied over typed text reads as applied, not as changed since", async () => {
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  type("notes.txt", "three", "three, typed");
  applyAll();
  const applied = ws().messages.flatMap((message) => message.edits ?? [])[0];
  assert.equal(applied.newText, text("notes.txt"));
  assert.equal(applied.oldText, "one\ntwo\nthree, typed\n");
});

test("a run says how many requests it holds, and is named by one whose change is still in it", async () => {
  const typed = { phase: "skip", typed: true };
  const run = () => app.boardRuns(ws().messages, null).map((each) => [each.title, each.more]);
  const strip = () => app.copyName(ws(), null);
  await say("Raise one", [[edit("notes.txt", "one", "ONE")]], typed);
  // What the editor sends itself, and an answer without a change, are no more of them.
  await say("Tests failed: look again", [[edit("notes.txt", "two", "2")]], {
    phase: "skip",
    automatic: true,
  });
  await say("Is that all?", [], typed);
  assert.deepEqual(run(), [["Raise one", 0]]);
  assert.equal(strip(), "Raise one");

  await say("Raise other", [[edit("other.txt", "other", "OTHER")]], typed);
  assert.deepEqual(run(), [["Raise one", 1]]);
  assert.equal(strip(), "Raise one + 1 more");
  assert.equal(app.appliesAlone(ws(), null), true);

  // The later of two changes to the file goes, and the one below it still waits.
  ws().rejectEdit(row("notes.txt").id);
  assert.equal(row("notes.txt").newText, "ONE\ntwo\nthree\n");
  assert.deepEqual(run(), [["Raise one", 1]]);
  ws().rejectEdit(row("notes.txt").id);
  assert.deepEqual(run(), [["Raise other", 0]]);
  assert.equal(strip(), "Raise other");
  applyAll();
  assert.deepEqual(run(), [["Raise other", 0]]);
  assert.equal(text("notes.txt"), "one\ntwo\nthree\n");
  assert.equal(text("other.txt"), "OTHER\n");
});

/** A request that is planned first, then built with the button. */
async function planAndBuild(message, steps) {
  await say(message, [], { typed: true });
  ws().patchMessage(ws().messages.at(-1).id, { plan: build.approvedPlan });
  await say("Build it.", steps, { ...build, typed: true });
}

test("a change in a tab of its own is named by a request whose change still waits in it", async () => {
  const edits = () => ws().messages.flatMap((message) => message.edits ?? []);
  const strip = () => app.openCopyIds(edits()).map((id) => app.copyName(ws(), id));
  const board = () => {
    const runs = app.boardRuns(ws().messages, null);
    return [...app.runNames(runs, app.namedCopies(ws())).values()].sort();
  };
  const typed = { phase: "skip", typed: true };
  await say("Raise other", [[edit("other.txt", "other", "OTHER")]], typed);
  // Named after what was asked for, not after the button.
  await planAndBuild("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  assert.deepEqual(strip(), ["Raise other", "Raise one"]);
  await say("Add more", [[edit("more.txt", "", "more\n")]], typed);
  assert.deepEqual(strip(), ["Raise other", "Raise one + 1 more"]);

  ws().rejectEdit(row("notes.txt").id);
  assert.deepEqual(strip(), ["Raise other", "Add more"]);
  assert.deepEqual(board(), ["Add more", "Raise other"]);
  // The same words again, in a new tab, get a number, and the tab that has them keeps its name.
  await planAndBuild("Add more", [[edit("notes.txt", "three", "THREE")]]);
  assert.deepEqual(strip(), ["Raise other", "Add more", "Add more (2)"]);
  assert.deepEqual(board(), ["Add more", "Add more (2)", "Raise other"]);
});

test("Undo says what was asked for, not that it was built", async () => {
  const typed = { phase: "skip", typed: true };
  const steps = () => ws().checkpoints.map((step) => step.label);
  await planAndBuild("Raise one", [[edit("notes.txt", "one", "ONE")]]);
  applyAll();
  // A question in between, and a typed go-ahead, are not what was asked for either.
  await say("Raise other", [], { typed: true });
  ws().patchMessage(ws().messages.at(-1).id, { plan: build.approvedPlan });
  await say("Is that all?", [], { typed: true }, "chat");
  await say("Go ahead", [[edit("other.txt", "other", "OTHER")]], { ...build, typed: true });
  applyAll();
  // It goes on with the newest request, not with the newest plan.
  await say("Raise two", [[edit("notes.txt", "two", "TWO")]], typed);
  applyAll();
  await say("continue", [[edit("notes.txt", "three", "THREE")]], typed);
  applyAll();
  assert.deepEqual(steps(), ["Raise one", "Raise other", "Raise two", "Raise two"]);
  assert.equal(undoLast().label, "Raise two");
  assert.equal(text("notes.txt"), "ONE\nTWO\nthree\n");
});
