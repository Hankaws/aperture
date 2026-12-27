import assert from "node:assert/strict";
import { test } from "node:test";
import { quickly } from "../test-helpers.ts";
import { ASKED, ASKED_ALREADY, NO_ONE_TO_ASK } from "./ask.ts";
import {
  AGENT_TOOLS,
  MAX_MOVED_FILES,
  executeTool,
  toolsForStep,
  type ToolContext,
} from "./tools.ts";

/**
 * What each agent tool does with a turn's staged state (`ToolContext`): the files the agent
 * sees, the edits it stages, the plan, the locks. These pin the behaviour Composer relies on,
 * so a change to `tools.ts` that alters what the model is told, or what is staged, shows here.
 */

function ctx(over: Partial<ToolContext> = {}): ToolContext {
  return {
    files: {
      "src/a.ts": "export const a = 1;\nexport const b = 2;\n",
      "src/b.ts": 'import { a } from "./a";\nexport const c = a + 1;\n',
      "docs/guide.md": "# Guide\n\nRead me.\n",
    },
    edits: [],
    plan: [],
    requirePlan: false,
    phase: "build",
    mode: "composer",
    ...over,
  };
}

const sure = { confidence: 0.9 };

test("the tool sets per step: reading cannot edit, review can only note", () => {
  const names = (kind: Parameters<typeof toolsForStep>[0]) =>
    toolsForStep(kind).map((t) => t.function.name);
  for (const edit of [
    "propose_edit",
    "rename_symbol",
    "move_file",
    "delete_file",
    "set_plan",
    "run_script",
  ]) {
    assert.ok(!names("read").includes(edit), `read step offers ${edit}`);
  }
  assert.ok(names("plan").includes("set_plan"));
  assert.ok(!names("plan").includes("propose_edit"));
  assert.deepEqual(names("review"), ["note_diff"]);
  assert.ok(!names("edit").includes("note_diff"));
  assert.equal(names("edit").length, AGENT_TOOLS.length - 1);
});

test("edits are locked in Ask mode, review mode, the plan phase, and before a required plan", async () => {
  const cases: Array<[Partial<ToolContext>, RegExp]> = [
    [{ mode: "chat" }, /Ask mode does not edit/],
    [{ role: "review" }, /Review mode/],
    [{ phase: "plan" }, /locked until the user clicks Build it/],
    [{ requirePlan: true }, /locked until you call set_plan/],
  ];
  for (const [over, said] of cases) {
    const c = ctx(over);
    for (const tool of ["propose_edit", "delete_file", "move_file", "rename_symbol"]) {
      assert.match(
        await executeTool(tool, { path: "src/a.ts", ...sure }, c),
        said,
        `${tool} with ${JSON.stringify(over)}`,
      );
    }
    assert.equal(c.edits.length, 0);
  }
  // Skipping the plan phase lifts the required plan.
  const skip = ctx({ requirePlan: true, phase: "skip" });
  const out = await executeTool(
    "propose_edit",
    { path: "src/a.ts", search: "1;", replace: "3;", ...sure },
    skip,
  );
  assert.match(out, /^Edit staged for src\/a\.ts/);
});

test("set_plan: refused in Ask mode, empty plans said so, the plan phase stops for Build it", async () => {
  assert.match(
    await executeTool("set_plan", { entries: [] }, ctx({ mode: "chat" })),
    /Ask mode does not plan/,
  );
  assert.match(await executeTool("set_plan", { entries: [] }, ctx()), /Plan was empty/);
  const plan = ctx({ phase: "plan" });
  const entries = [
    { content: "Read the code", status: "pending" },
    { content: "Fix it", status: "pending" },
  ];
  assert.match(await executeTool("set_plan", { entries }, plan), /Plan set \(2 steps\)\. Stop\./);
  assert.equal(plan.plan.length, 2);
  assert.match(await executeTool("set_plan", { entries }, ctx()), /Update statuses as you go/);
});

test("propose_edit stages a search-and-replace, with the text before and after", async () => {
  const c = ctx();
  const out = await executeTool(
    "propose_edit",
    {
      path: "src/a.ts",
      search: "export const b = 2;",
      replace: "export const b = 3;",
      description: "Bump b",
      ...sure,
    },
    c,
  );
  assert.equal(out, "Edit staged for src/a.ts. The user must accept it in the UI.");
  assert.equal(c.edits.length, 1);
  const [edit] = c.edits;
  assert.equal(edit!.path, "src/a.ts");
  assert.equal(edit!.description, "Bump b");
  assert.equal(edit!.status, "pending");
  assert.match(edit!.oldText, /b = 2/);
  assert.match(edit!.newText, /b = 3/);
  assert.equal(c.files["src/a.ts"], edit!.newText, "later tools see the staged text");
});

test("propose_edit drops an unsure edit and rejects a search that is not there", async () => {
  const c = ctx();
  const unsure = await executeTool(
    "propose_edit",
    { path: "src/a.ts", search: "1;", replace: "2;", confidence: 0.5 },
    c,
  );
  assert.match(unsure, /Confidence is below 0\.8, so nothing was staged/);
  const missing = await executeTool(
    "propose_edit",
    { path: "src/a.ts", search: "const z = 9;", replace: "", ...sure },
    c,
  );
  assert.match(missing, /^Edit rejected: /);
  assert.match(missing, /Nearby:\n/);
  assert.equal(c.edits.length, 0);
  assert.equal(c.files["src/a.ts"], "export const a = 1;\nexport const b = 2;\n");
});

test("propose_edit creates a new file from an empty search, but never a secrets file", async () => {
  const c = ctx();
  assert.equal(
    await executeTool(
      "propose_edit",
      { path: "src/new.ts", search: "", replace: "export {};\n", ...sure },
      c,
    ),
    "Edit staged for src/new.ts: a new file.",
  );
  assert.equal(c.files["src/new.ts"], "export {};\n");
  assert.equal(c.edits[0]!.oldText, "");
  assert.match(
    await executeTool("propose_edit", { path: ".env", search: "", replace: "KEY=1", ...sure }, c),
    /secrets file/,
  );
  assert.equal(c.files[".env"], undefined);
  assert.match(
    await executeTool(
      "propose_edit",
      { path: "src/missing.ts", search: "x", replace: "y", ...sure },
      c,
    ),
    /File not found: src\/missing\.ts\. To create it, pass an empty search/,
  );
});

test("a path that climbs out of the project stages nothing", async () => {
  const c = ctx();
  for (const path of ["../outside.ts", "src/../../etc/passwd", "~/x"]) {
    const out = await executeTool("propose_edit", { path, search: "", replace: "x", ...sure }, c);
    assert.match(out, /^File not found: /, path);
  }
  assert.equal(c.edits.length, 0);
  assert.deepEqual(Object.keys(c.files).sort(), ["docs/guide.md", "src/a.ts", "src/b.ts"]);
});

test("a file too large to send is never edited, moved or removed", async () => {
  const c = ctx({ leftOut: new Set(["src/big.json"]) });
  const said = /Not staged: src\/big\.json is too large/;
  assert.match(
    await executeTool(
      "propose_edit",
      { path: "src/big.json", search: "", replace: "{}", ...sure },
      c,
    ),
    said,
  );
  assert.match(await executeTool("delete_file", { path: "src/big.json", ...sure }, c), said);
  assert.match(
    await executeTool("move_file", { from: "src/big.json", to: "data/big.json", ...sure }, c),
    said,
  );
  assert.equal(c.edits.length, 0);
});

test("the lessons file grows by a bullet and is never moved or removed", async () => {
  const c = ctx();
  const out = await executeTool(
    "propose_edit",
    { path: ".aperture/lessons.md", search: "", replace: "- Run the tests first", ...sure },
    c,
  );
  assert.equal(out, "Edit staged for .aperture/lessons.md. The user must accept it in the UI.");
  assert.match(c.files[".aperture/lessons.md"]!, /Run the tests first/);
  assert.match(
    await executeTool("delete_file", { path: ".aperture/lessons.md", ...sure }, c),
    /lessons file stays/,
  );
  assert.match(
    await executeTool(
      "move_file",
      { from: ".aperture/lessons.md", to: "notes/lessons.md", ...sure },
      c,
    ),
    /lessons file stays where it is/,
  );
});

test("read_file numbers lines, reads a range, and suggests a path it cannot find", async () => {
  const c = ctx();
  assert.equal(
    await executeTool("read_file", { path: "src/a.ts" }, c),
    "   1 export const a = 1;\n   2 export const b = 2;\n   3 ",
  );
  assert.equal(
    await executeTool("read_file", { path: "src/a.ts", startLine: 2, endLine: 2 }, c),
    "   2 export const b = 2;",
  );
  assert.match(
    await executeTool("read_file", { path: "a.ts" }, c),
    /File not found: a\.ts\. Did you mean:\nsrc\/a\.ts/,
  );
});

test("list_dir lists files under a folder with their lengths", async () => {
  const c = ctx();
  assert.equal(
    await executeTool("list_dir", { prefix: "src" }, c),
    "src/a.ts  (3 lines)\nsrc/b.ts  (3 lines)",
  );
  assert.equal(await executeTool("list_dir", { prefix: "nowhere" }, c), "(empty)");
});

test("grep finds lines, and says when it searched as plain text", async () => {
  const c = ctx();
  assert.equal(
    await executeTool("grep", { pattern: "export const \\w = 2" }, c),
    "src/a.ts:2: export const b = 2;",
  );
  const nested = await executeTool("grep", { pattern: "(a+)+$" }, c);
  assert.match(nested, /^Searched as plain text, not as a regular expression: it repeats a group/);
  assert.match(nested, /No matches\.$/);
});

test("semantic_search shows eight places with their code and names eight more, whatever the project's size", async () => {
  // Only the first 220,000 characters used to be searched; this is ten times that.
  const files: Record<string, string> = {};
  for (let i = 0; i < 40; i++)
    files[`src/a${i}.ts`] =
      `export function step${i}() {\n${"  await tick(1);\n".repeat(3_500)}}\n`;
  for (let i = 0; i < 20; i++)
    files[`src/z${i}.ts`] = `export function heat${i}() {\n  return thermostat;\n}\n`;
  const c = ctx({ files });
  const said = await executeTool("semantic_search", { query: "thermostat" }, c);
  const shown = [...said.matchAll(/^# src\/z\d+\.ts {2}heat\d+ {2}L1-L\d$/gm)];
  const named = [...said.matchAll(/^- src\/z\d+\.ts {2}heat\d+ {2}L1-L\d$/gm)];
  assert.deepEqual([shown.length, named.length], [8, 8]);
  assert.match(said, /Weaker matches, by name only:\n- /);

  // It searches the project as this run has changed it.
  c.files["src/new.ts"] = "export const coolingFan = 1;\n";
  const fan = await executeTool("semantic_search", { query: "cooling fan" }, c);
  assert.equal(fan, "# src/new.ts  coolingFan  L1-L2\nexport const coolingFan = 1;\n");
  assert.match(
    await executeTool("semantic_search", { query: "submarine" }, c),
    /Nothing in the project has these words/,
  );
});

test("delete_file stages the removal and names what still imports it", async () => {
  const c = ctx();
  const out = await executeTool("delete_file", { path: "src/a.ts", reason: "unused", ...sure }, c);
  assert.match(out, /^Edit staged: src\/a\.ts removed\. Still imported by src\/b\.ts/);
  assert.equal(c.files["src/a.ts"], undefined);
  assert.equal(c.edits[0]!.deleted, true);
  assert.equal(c.edits[0]!.description, "Remove src/a.ts: unused");
  assert.equal(
    await executeTool("delete_file", { path: "docs/guide.md", ...sure }, c),
    "Edit staged: docs/guide.md removed. Nothing imports it.",
  );
  assert.match(
    await executeTool("delete_file", { path: "src/none.ts", ...sure }, c),
    /File not found: src\/none\.ts/,
  );
});

test("delete_file removes every file in a folder and leaves the lessons file", async () => {
  const c = ctx();
  c.files["old/a.ts"] = "export const a = 1;\n";
  c.files["old/b.ts"] = "export const b = 2;\n";
  c.files[".aperture/lessons.md"] = "- keep\n";
  c.files[".aperture/notes.md"] = "note\n";
  const out = await executeTool("delete_file", { path: "old", reason: "unused", ...sure }, c);
  assert.match(out, /^Edit staged: old removed \(2 files\)\./);
  assert.equal(c.files["old/a.ts"], undefined);
  assert.equal(c.files["old/b.ts"], undefined);
  assert.equal(c.edits.filter((edit) => edit.deleted).length, 2);
  const lessons = await executeTool("delete_file", { path: ".aperture", ...sure }, c);
  assert.match(lessons, /The lessons file stays/);
  assert.equal(c.files[".aperture/lessons.md"], "- keep\n");
  assert.equal(c.files[".aperture/notes.md"], undefined);
});

test("move_file moves a file that is not TypeScript, and says nothing was updated to point at it", async () => {
  const c = ctx();
  const out = await executeTool(
    "move_file",
    { from: "docs/guide.md", to: "docs/start.md", ...sure },
    c,
  );
  assert.match(out, /^Edit staged: docs\/guide\.md moved to docs\/start\.md\. Not TypeScript/);
  assert.equal(c.files["docs/guide.md"], undefined);
  assert.equal(c.files["docs/start.md"], "# Guide\n\nRead me.\n");
  assert.deepEqual(
    c.edits.map((e) => [e.path, Boolean(e.deleted)]),
    [
      ["docs/guide.md", true],
      ["docs/start.md", false],
    ],
  );
});

test("a file moved twice in one run says where it is in the project", async () => {
  const c = ctx();
  const move = (from: string, to: string) => executeTool("move_file", { from, to, ...sure }, c);
  await move("docs/guide.md", "docs/start.md");
  await executeTool(
    "propose_edit",
    { path: "docs/start.md", search: "Read me.", replace: "Start here.", ...sure },
    c,
  );
  await move("docs", "help");
  assert.equal(c.files["help/start.md"], "# Guide\n\nStart here.\n");
  const arrived = c.edits.filter((edit) => edit.movedFrom);
  assert.deepEqual(
    arrived.map((edit) => [edit.path, edit.movedFrom]),
    [
      ["docs/start.md", "docs/guide.md"],
      ["help/start.md", "docs/guide.md"],
    ],
  );
});

test("move_file refuses a folder bigger than one move", async () => {
  const files: Record<string, string> = {};
  for (let i = 0; i <= MAX_MOVED_FILES; i++) files[`assets/f${i}.txt`] = "x";
  const c = ctx({ files });
  assert.match(
    await executeTool("move_file", { from: "assets", to: "static", ...sure }, c),
    new RegExp(`assets has ${MAX_MOVED_FILES + 1} files; move at most ${MAX_MOVED_FILES} at once`),
  );
  assert.equal(c.edits.length, 0);
});

test("TypeScript-only tools say so where TypeScript is not loaded", async () => {
  const c = ctx();
  assert.equal(
    await executeTool("find_symbol", { query: "a" }, c),
    "TypeScript is not available here. Use grep instead.",
  );
  assert.equal(
    await executeTool("find_references", { path: "src/a.ts", name: "a" }, c),
    "TypeScript is not available here. Use grep instead.",
  );
  assert.match(
    await executeTool("rename_symbol", { path: "src/a.ts", name: "a", newName: "z", ...sure }, c),
    /Rename with propose_edit in each file instead/,
  );
});

test("run_script: refused without a runner, handed to the tab when it can, run otherwise", async () => {
  assert.match(
    await executeTool("run_script", { script: "test" }, ctx()),
    /Running is not available/,
  );
  assert.equal(await executeTool("run_script", {}, ctx()), "run_script needs a script name.");
  const handOff = ctx({ handOff: (script) => `Handed ${script} to the tab.` });
  assert.equal(
    await executeTool("run_script", { script: "test" }, handOff),
    "Handed test to the tab.",
  );
  const run = ctx({
    runScript: async (script) => ({ text: `ran ${script}: ok`, passed: true, ran: true }),
  });
  assert.equal(await executeTool("run_script", { script: "test" }, run), "ran test: ok");
});

test("note_diff keeps a sure bug on its pending edit and drops the rest, counting both", async () => {
  const c = ctx({ reviewTally: { kept: 0, dropped: 0 } });
  await executeTool("propose_edit", { path: "src/a.ts", search: "1;", replace: "10;", ...sure }, c);
  assert.equal(
    await executeTool("note_diff", { path: "src/a.ts", text: "fine", bug: false }, c),
    "Not a bug. No note added.",
  );
  assert.match(
    await executeTool(
      "note_diff",
      { path: "src/a.ts", text: "maybe", bug: true, confidence: 0.4 },
      c,
    ),
    /^Dropped/,
  );
  assert.equal(
    await executeTool(
      "note_diff",
      { path: "src/a.ts", text: "a is now 10", bug: true, confidence: 0.95 },
      c,
    ),
    "Note added on src/a.ts.",
  );
  assert.equal(c.edits[0]!.notes?.at(-1)?.text, "a is now 10");
  assert.deepEqual(c.reviewTally, { kept: 1, dropped: 2 });
  assert.match(
    await executeTool("note_diff", { path: "src/b.ts", text: "x", bug: true, confidence: 0.9 }, c),
    /No pending edit for src\/b\.ts/,
  );
});

test("ask_user asks once, and only when someone is there to answer", async () => {
  assert.equal(await executeTool("ask_user", { question: "Which one?" }, ctx()), NO_ONE_TO_ASK);
  const c = ctx({ canAsk: true });
  assert.equal(await executeTool("ask_user", { question: "Which one?" }, c), ASKED);
  assert.equal(await executeTool("ask_user", { question: "And this?" }, c), ASKED_ALREADY);
});

test("tools with nothing behind them say what to do instead", async () => {
  const c = ctx();
  assert.match(
    await executeTool("web_fetch", { url: "https://example.com" }, c),
    /Ask the user to paste/,
  );
  assert.match(
    await executeTool("mcp_call", { server: "s", tool: "t" }, c),
    /No MCP servers are connected/,
  );
  assert.equal(await executeTool("teleport", {}, c), "Unknown tool: teleport");
});

test("semantic_search looks up the start of a very long question, and quickly", async () => {
  const files = Object.fromEntries(
    Array.from({ length: 150 }, (_, i) => [
      `src/part${i}.ts`,
      `export function part${i}(cart: number) {\n  return cart + ${i};\n}\n`,
    ]),
  );
  const words = Array.from({ length: 200_000 }, (_, i) => `word${i}`).join(" ");
  const answer = await quickly(() =>
    executeTool("semantic_search", { query: `part7 cart ${words}` }, ctx({ files })),
  );
  assert.match(answer, /^# src\/part7\.ts {2}part7/);
});
