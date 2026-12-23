import assert from "node:assert/strict";
import { test } from "node:test";
import { collectSessionUpdates, parseJsonRpc } from "./protocol.ts";
import { restoreRedacted } from "../agent/unredact.ts";
import { redactSecrets } from "../security/redact.ts";
import type { AgentStreamEvent } from "../agent/events.ts";
import type { AcpProject } from "./files.ts";
import { followRun, legacyEdits } from "./map.ts";

function follow(updates: unknown[], project: AcpProject) {
  const events: AgentStreamEvent[] = [];
  const run = followRun(project, (event) => events.push(event));
  for (const update of collectSessionUpdates(updates)) run.add(update);
  return { events, ...run.end() };
}

test("parseJsonRpc accepts requests and results", () => {
  const req = parseJsonRpc({ jsonrpc: "2.0", id: 1, method: "session/new", params: { cwd: "/" } });
  assert.equal(req && "method" in req ? req.method : "", "session/new");
  const res = parseJsonRpc({ jsonrpc: "2.0", id: 1, result: { sessionId: "s1" } });
  assert.equal(res && "result" in res ? (res.result as { sessionId: string }).sessionId : "", "s1");
  assert.equal(parseJsonRpc({ foo: 1 }), null);
});

test("collectSessionUpdates walks notifications and nested arrays", () => {
  const updates = collectSessionUpdates({
    jsonrpc: "2.0",
    id: 3,
    result: { stopReason: "end_turn" },
    updates: [
      { sessionUpdate: "plan", entries: [{ content: "Read store", status: "pending" }] },
      {
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: "s1",
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "t1",
            title: "Edit",
            kind: "edit",
            content: [{ type: "diff", path: "src/store.ts", oldText: "a", newText: "b" }],
          },
        },
      },
    ],
  });
  assert.equal(updates[0]?.sessionUpdate, "plan");
  assert.equal(updates[1]?.sessionUpdate, "tool_call");
});

test("a run's plan, words and steps become Composer events, and its change waits for the end", () => {
  const mapped = follow(
    [
      { sessionUpdate: "plan", entries: [{ content: "Fix off-by-one", status: "in_progress" }] },
      { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Patching store." } },
      {
        sessionUpdate: "tool_call",
        toolCallId: "c1",
        title: "Edit",
        kind: "edit",
        locations: [{ path: "src/store.ts" }],
        content: [
          {
            type: "diff",
            path: "src/store.ts",
            oldText: "return tasks",
            newText: "return tasks.slice(0)",
          },
        ],
      },
    ],
    { files: { "src/store.ts": "return tasks" } },
  );
  assert.equal(mapped.plan[0]?.content, "Fix off-by-one");
  assert.equal(mapped.text, "Patching store.");
  assert.equal(mapped.edits[0]?.path, "src/store.ts");
  assert.equal(mapped.traces[0]?.name, "Edit");
  assert.ok(mapped.events.some((e) => e.type === "plan"));
  assert.deepEqual(
    mapped.events.map((e) => e.type),
    ["plan", "text", "trace", "status"],
  );
});

const file = "line one\nreturn tasks\nline three\n";
const call = (id: string, content: unknown[], extra = {}) => ({
  sessionUpdate: "tool_call",
  toolCallId: id,
  content,
  ...extra,
});
const diff = (path: string, oldText: string | null, newText: string) => ({
  type: "diff",
  path,
  oldText,
  newText,
});
const staged = (updates: unknown[], files: Record<string, string>, leftOut?: string[]) => {
  const { edits, refused } = follow(updates, { files, leftOut });
  return { edits: edits.map((e) => [e.path, e.oldText, e.newText]), refused };
};

test("a change given as only its lines is placed in the file, not saved as the file", () => {
  const files = { "src/store.ts": file };
  const once = staged(
    [call("1", [diff("/src/store.ts", "return tasks", "return $&.slice()")])],
    files,
  );
  assert.deepEqual(once, {
    edits: [["src/store.ts", file, "line one\nreturn $&.slice()\nline three\n"]],
    refused: [],
  });
  // The second change is made to the result of the first.
  const twice = staged(
    [
      call("1", [diff("src/store.ts", "line one", "line 1")]),
      call("2", [diff("src/store.ts", "line 1\nreturn tasks", "line 1\nreturn []")]),
    ],
    files,
  );
  assert.deepEqual(twice.edits, [["src/store.ts", file, "line 1\nreturn []\nline three\n"]]);
  // A whole file is still a whole file, and null means a new one.
  assert.deepEqual(
    staged([call("1", [diff("src/store.ts", file, "all new"), diff("a.ts", null, "new")])], files),
    {
      edits: [
        ["src/store.ts", file, "all new"],
        ["a.ts", "", "new"],
      ],
      refused: [],
    },
  );
});

test("a change with no one place in the file is refused, and said so", () => {
  const files = { "a.ts": "x\nx\n" };
  const { edits, refused } = staged(
    [
      call("1", [
        diff("a.ts", "x", "y"),
        diff("a.ts", "gone", "y"),
        diff("b.ts", "some lines", "y"),
        diff("big.ts", null, "rewritten"),
        diff("../../etc/x", null, "y"),
        diff(".env", null, "A=1"),
      ]),
    ],
    files,
    ["big.ts"],
  );
  assert.deepEqual(edits, []);
  assert.deepEqual(
    refused.map((line) => line.replace("Not staged: ", "")),
    [
      "a change to a.ts matches more than one place in the file.",
      "a change to a.ts matches nothing in the file.",
      "b.ts is not in the project, so its change has no place.",
      "big.ts is too large to send to the agent. Edit it by hand.",
      "../../etc/x is outside the project.",
      ".env is a secrets file, which Aperture does not keep.",
    ],
  );
});

test("a later update replaces a call's change, and a failed call has none", () => {
  const files = { "a.ts": "one\ntwo\n" };
  const first = call("1", [diff("a.ts", "one", "1")]);
  const update = (content: unknown[] | undefined, status: string) => ({
    sessionUpdate: "tool_call_update",
    toolCallId: "1",
    status,
    content,
  });
  const one = [["a.ts", "one\ntwo\n", "1\ntwo\n"]];
  assert.deepEqual(staged([first, first], files).edits, one);
  assert.deepEqual(staged([first, update(undefined, "completed")], files).edits, one);
  assert.deepEqual(
    staged([first, update([{ type: "content" }], "completed")], files).edits,
    one,
    "saying the change was made is not taking it back",
  );
  assert.deepEqual(
    staged([first, update([diff("a.ts", "one\ntwo", "1\ntwo")], "completed")], files).edits,
    one,
  );
  assert.deepEqual(staged([first, update(undefined, "failed")], files).edits, []);
});

test("a line hidden from the agent keeps its real value when its whole-file answer is accepted", () => {
  // In parts, so that no check takes this file for one holding a key.
  const key = ["sk", "live", "abcdefghijklmnop1234"].join("-");
  const real = `const apiKey = "${key}";\nexport const n = 1;\n`;
  const shown = redactSecrets(real, "src/key.ts");
  assert(!shown.includes(key));
  const { edits } = legacyEdits(
    [{ path: "src/key.ts", newText: shown.replace("n = 1", "n = 2") }],
    {
      files: { "src/key.ts": shown },
    },
  );
  const [back] = restoreRedacted(edits, { "src/key.ts": real });
  assert.equal(back?.newText, real.replace("n = 1", "n = 2"));
});

test("a step takes the name it is given later, and says when it failed", () => {
  const step = (sessionUpdate: string, toolCallId: string, extra: object) => ({
    sessionUpdate,
    toolCallId,
    ...extra,
  });
  const { traces } = follow(
    [
      step("tool_call", "1", { title: "Edit", status: "pending" }),
      step("tool_call_update", "1", { title: "Edit a.ts", locations: [{ path: "a.ts" }] }),
      step("tool_call", "2", { title: "Run tests" }),
      step("tool_call_update", "2", { status: "failed" }),
      step("tool_call_update", "1", { status: "completed" }),
    ],
    { files: {} },
  );
  assert.deepEqual(
    traces.map((t) => [t.name, t.args, t.resultPreview]),
    [
      ["Edit a.ts", { path: "a.ts" }, "completed"],
      ["Run tests (failed)", {}, "failed"],
    ],
  );
});
