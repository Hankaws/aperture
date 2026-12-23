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
import { createServer } from "vite";
import { edits, reads, says, startAgentStandIn, writes } from "./agent-stand-in.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const cacheDir = mkdtempSync(join(tmpdir(), "waiting-changes-"));
const realFetch = globalThis.fetch;
const OUTSIDER = "ag_outsider";

let vite;
/** The app's modules this test calls. */
const app = {};
/** What the model does next: one entry a step, a list of tool calls or the closing words. */
let script = [];
/** The requests sent, as the server got them. */
let requests = [];
/** An agent on someone else's server, on a port of this computer. */
let outsider;

const model = async () => {
  const step = script.shift() ?? "Done.";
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
            : undefined,
      },
    ],
  });
  outsider = await startAgentStandIn();
  for (const path of [
    "acp/http",
    "agent/run",
    "agent/loop",
    "jobs/open-job",
    "security/agent-guard.server",
    "ui-store",
    "workspace/edits",
    "workspace/store",
    "workspace/verify-id",
  ])
    Object.assign(app, await vite.ssrLoadModule(`/src/lib/${path}.ts`));
});

after(async () => {
  await vite?.close();
  outsider?.close();
  globalThis.fetch = realFetch;
  delete globalThis.localStorage;
  delete globalThis.runInline;
  rmSync(cacheDir, { recursive: true, force: true });
});

const ws = () => app.useWorkspace.getState();
const text = (path) => ws().files[path];
/** The rows of the review strip: one a file, on the copy on screen. */
const shown = () => app.editsUnderCheck(ws().messages, ws().activeCopyId);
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
  assert.equal(ws().revertCommit(ws().commits.at(-1).id).ok, true);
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
  await say("Two files", [[edit("notes.txt", "one", "ONE"), edit("other.txt", "OTHER", "Other")]]);
  await say("Fix one of them", [[edit("notes.txt", "two", "TWO")]], {
    phase: "skip",
    pendingEdits: shown(),
  });
  applyAll();
  assert.equal(text("notes.txt"), "ONE\nTWO\nthree\n");
  assert.equal(text("other.txt"), "Other\n");
});

test("a value hidden from the agent is still there after follow-ups, and after an edit by hand", async () => {
  const file = (name) => `password: "correct-horse-battery"\nname: ${name}\ncolor: red\n`;
  app.useWorkspace.setState({ files: { "app.yml": file("one") } });
  await say("Rename", [[edit("app.yml", "name: one", "name: two")]]);
  assert.equal(JSON.stringify(row("app.yml")).includes("[redacted"), false);
  // Typed into the file while the change waits.
  app.useWorkspace.setState({ files: { "app.yml": `${file("one")}size: 1\n` } });
  await say("Recolor", [[edit("app.yml", "color: red", "color: blue")]]);
  assert.equal(row("app.yml").newText, file("two").replace("red", "blue"));
  assert.equal(row("app.yml").oldText, file("one"));
});

test("a background job's change to a file with a hidden value keeps it, whatever became of the one that waited", async () => {
  const file = (name, color) =>
    `password: "correct-horse-battery"\nname: ${name}\ncolor: ${color}\n`;
  const decided = {
    "still waits": () => undefined,
    "was applied": () => applyOne("app.yml"),
    "was rejected": () => ws().rejectEdit(row("app.yml").id),
  };
  // As Composer queues it, with the change that waits: for the built-in Claude Code, Codex or
  // OpenCode, and for an agent on someone else's server.
  for (const agent of ["builtin:claude-code", OUTSIDER])
    for (const [fate, decide] of Object.entries(decided)) {
      app.useWorkspace.setState({ files: { "app.yml": file("one", "red") }, messages: [] });
      await say("Rename", [[edit("app.yml", "name: one", "name: two")]]);
      const sent = app.agentPayload("Recolor", "composer", null, agent, { phase: "skip" });
      script = [[edit("app.yml", "color: red", "color: blue")], "Done."];
      outsider.will(() => [edits("/app.yml", "color: red", "color: blue")]);
      const done = await answer(sent, () => undefined);
      decide();
      const why = `${agent}: the change ${fate}`;
      const job = { id: why, status: "done", projectId: ws().projectId, ...done };
      app.openJobInComposer(JSON.parse(JSON.stringify(job)));
      const { newText, notes } = row("app.yml");
      if (fate === "was applied") assert.match(notes?.[0]?.text ?? "", /hid from the agent/, why);
      else assert.equal(newText, file("two", "blue"), why);
    }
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
    /\n> Rename it\. .* password: \[redacted\]\n\nThe answer:\n> It is two now\.\n/,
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
