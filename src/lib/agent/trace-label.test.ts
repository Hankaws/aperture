import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { TraceLabel } from "./trace-label.ts";

/** tools.ts pulls in the whole app (the `@/` imports), so its tool names are read from the source. */
const TOOLS_SOURCE = readFileSync(new URL("./tools.ts", import.meta.url), "utf8");
const AGENT_TOOL_NAMES = [...TOOLS_SOURCE.matchAll(/function: \{\s*name: "([a-z_]+)"/g)].map(
  (match) => match[1],
);

const sentence = (name: string, args: Record<string, string | number | boolean | null> = {}) =>
  TraceLabel.sentence({ name, args });

test("every tool the agent has reads as a sentence, not as its name", () => {
  const names = AGENT_TOOL_NAMES;
  assert.equal(names.length, 18);
  assert.deepEqual(
    [...names].sort(),
    [...TraceLabel.toolNames].sort(),
    "a tool without a sentence (or a sentence without a tool)",
  );
  for (const name of names) {
    const line = sentence(name);
    assert.ok(!line.includes("_"), `${name}: ${line}`);
    assert.match(line, /^[A-Z]/, name);
  }
});

test("a step names what it touched", () => {
  assert.equal(sentence("read_file", { path: "src/store.ts" }), "Read src/store.ts");
  assert.equal(
    sentence("read_file", { path: "src/store.ts", startLine: 10, endLine: 40 }),
    "Read src/store.ts (lines 10–40)",
  );
  assert.equal(
    sentence("grep", { pattern: "listTasks", path: "src" }),
    "Searched files for “listTasks” in src",
  );
  assert.equal(
    sentence("semantic_search", { query: "where tasks load" }),
    "Searched the project for “where tasks load”",
  );
  assert.equal(sentence("list_dir", {}), "Listed the project's files");
  assert.equal(sentence("list_dir", { prefix: "src/lib" }), "Listed src/lib");
  assert.equal(sentence("find_references", { name: "listTasks" }), "Found where listTasks is used");
  assert.equal(sentence("rename_symbol", { name: "a", newName: "b" }), "Renamed a to b");
  assert.equal(sentence("move_file", { from: "a.ts", to: "b.ts" }), "Moved a.ts to b.ts");
  assert.equal(sentence("delete_file", { path: "old.ts" }), "Removed old.ts");
  assert.equal(
    sentence("propose_edit", { path: "src/store.ts" }),
    "Proposed an edit to src/store.ts",
  );
  assert.equal(sentence("run_script", { script: "test" }), "Ran test");
  assert.equal(
    sentence("mcp_call", { server: "github", tool: "list_issues" }),
    "Called list_issues on github",
  );
  assert.equal(
    sentence("set_plan", { entries: JSON.stringify([{ content: "a" }, { content: "b" }]) }),
    "Updated the plan (2 steps)",
  );
  assert.equal(sentence("set_plan", { entries: "not json" }), "Updated the plan");
  assert.equal(sentence("note_diff", { path: "a.ts", bug: true }), "Noted a bug in a.ts");
});

test("a long query is cut, and a missing argument does not print undefined", () => {
  assert.match(
    sentence("semantic_search", { query: "x".repeat(200) }),
    /^Searched the project for “x{59}…”$/,
  );
  assert.equal(sentence("read_file"), "Read a file");
  assert.ok(!sentence("move_file").includes("undefined"));
});

test("steps shown under another name still read as sentences", () => {
  // An ACP agent's steps are named Read, Grep, Search, LS, Edit and Plan.
  assert.equal(sentence("Read", { path: "src/a.ts" }), "Read src/a.ts");
  assert.equal(sentence("Edit", { path: "src/a.ts" }), "Proposed an edit to src/a.ts");
  assert.equal(sentence("LS", {}), "Listed the project's files");
  // A review of several files puts the file first.
  assert.equal(sentence("src/a.ts · read_file", { path: "src/a.ts" }), "src/a.ts · Read src/a.ts");
});

test("a name that is not one of ours keeps its name and its detail", () => {
  assert.equal(sentence("custom_tool", { path: "x.ts" }), "custom tool · x.ts");
  assert.equal(sentence("custom_tool"), "custom tool");
  assert.equal(sentence("src/a.ts"), "src/a.ts", "a file that failed in a multi-file review");
});

test("a duration shows only from one second", () => {
  assert.equal(TraceLabel.duration(0), null);
  assert.equal(TraceLabel.duration(999), null);
  assert.equal(TraceLabel.duration(Number.NaN), null);
  assert.equal(TraceLabel.duration(1000), "1.0s");
  assert.equal(TraceLabel.duration(1250), "1.2s");
  assert.equal(TraceLabel.duration(9999), "9.9s");
  assert.equal(TraceLabel.duration(12_400), "12s");
  assert.equal(TraceLabel.duration(65_000), "1m 5s");
});
