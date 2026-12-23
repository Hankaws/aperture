import assert from "node:assert/strict";
import { test } from "node:test";
import { pendingApprovals } from "../jobs/notifications.ts";
import { trimHistory, validMessages } from "../workspace/persist.ts";
import type { ChatMessage } from "../workspace/types.ts";
import {
  closedPermissions,
  describeCall,
  isWaiting,
  readPermission,
  withPermission,
  type AgentPermission,
} from "./permission.ts";
import type { AcpToolCallUpdate } from "./protocol.ts";

const describe = (call: object) => describeCall(call as AcpToolCallUpdate);

test("a step is shown whole, in the agent's words", () => {
  // The older Claude Code bridge puts the command in backticks and says it twice.
  assert.equal(
    describe({ title: "`npm test`", rawInput: { command: "npm test", timeout: null } }),
    "npm test",
  );
  assert.equal(
    describe({
      title: "Deploy",
      rawInput: { command: ["bash", "-lc", "make ship"], force: true },
      content: [{ type: "content", content: { type: "text", text: "It asked for this." } }],
    }),
    'Deploy\ncommand: ["bash","-lc","make ship"]\nforce: true\nIt asked for this.',
  );
  assert.equal(describe({}), "It did not say what.");
  assert.equal(describe({ title: "x".repeat(100_001) }), null);
});

test("a change is shown by its lines, once", () => {
  const change = (oldText: string | null, newText: string) => ({
    type: "diff",
    path: "/a.ts",
    oldText,
    newText,
  });
  // As Claude Code asks to edit: the replaced lines, and the same again as the tool's input.
  assert.equal(
    describe({
      title: "Edit /a.ts",
      locations: [{ path: "/a.ts", line: 3 }],
      rawInput: { file_path: "/a.ts", old_string: "a\nb", new_string: "a\nc", replace_all: true },
      content: [change("a\nb", "a\nc")],
    }),
    "Edit /a.ts\n/a.ts\n  a\n- b\n+ c\nreplace_all: true",
  );
  // As Gemini CLI does: the whole file before and after.
  const file = ["1", "2", "3", "4", "5", "6"];
  assert.equal(
    describe({
      title: "Edit",
      content: [change(file.join("\n"), file.join("\n").replace("6", "six"))],
    }),
    "Edit\n/a.ts\n··· 3 unchanged\n  4\n  5\n- 6\n+ six",
  );
  const added = change(null, "one\ntwo");
  const emptied = change("one\ntwo", "");
  assert.equal(describe({ content: [added] }), "/a.ts\n+ one\n+ two");
  assert.equal(describe({ content: [emptied] }), "/a.ts\n- one\n- two");
});

test("a step cannot hide what it is, and shows no key", () => {
  assert.equal(describe({ title: "ls \u202egnp.exe\u0007" }), "ls \\u{202e}gnp.exe\\u{7}");
  const key = ["gh", "p_", "a1B2".repeat(9)].join("");
  assert(!describe({ title: `curl -H "Authorization: Bearer ${key}"` })!.includes(key));
});

test("a request without a step or a choice is not one", () => {
  const options = [{ optionId: "yes", name: "Allow\n it", kind: "allow_once" }];
  assert.deepEqual(readPermission({ toolCall: { toolCallId: "1" }, options })?.options, [
    { id: "yes", name: "Allow it", kind: "allow_once" },
  ]);
  assert.equal(readPermission({ toolCall: { toolCallId: "1" }, options: [] }), null);
  assert.equal(readPermission({ toolCall: {}, options }), null);
  assert.equal(readPermission(undefined), null);
});

const ASK: AgentPermission = {
  id: "0",
  agent: "Helper",
  kind: "execute",
  what: "npm test",
  options: [{ id: "yes", name: "Allow", kind: "allow_once" }],
  ticket: "sealed",
  until: 1,
};

test("an answer stays when the agent goes on, and only an open request waits", () => {
  const [answered] = withPermission([{ ...ASK, answer: "Allow" }], { ...ASK, ticket: undefined });
  assert.equal(answered?.answer, "Allow");
  assert.equal(withPermission(undefined, ASK).length, 1);
  assert.equal(withPermission([ASK], { ...ASK, id: "1" }).length, 2);
  assert(isWaiting(ASK));
  assert(!isWaiting({ ...ASK, answer: "Allow" }));
  assert(!isWaiting({ ...ASK, ticket: undefined }));
});

test("a saved chat keeps what was asked, and nothing to answer it with", () => {
  const message = { id: "m", role: "assistant", content: "", createdAt: 1 } as ChatMessage;
  const waiting = { ...message, permissions: [ASK] };
  assert.deepEqual(pendingApprovals([waiting], true), [
    { id: "m", label: "Answer permission request" },
  ]);
  const kept = { id: "0", agent: "Helper", kind: "execute", what: "npm test", options: [] };
  for (const [saved] of [trimHistory([waiting], []), validMessages([waiting])]) {
    assert.deepEqual(saved?.permissions, [kept]);
    assert.deepEqual(pendingApprovals([saved!], true), []);
  }
  assert.deepEqual(closedPermissions([{ ...ASK, answer: "Allow" }, { id: 3 }, null]), [
    { ...kept, answer: "Allow" },
  ]);
  const [short] = closedPermissions([{ ...ASK, what: "x".repeat(9000) }])!;
  assert.equal(short?.what, `${"x".repeat(1999)}…`);
  assert.deepEqual(closedPermissions([short]), [short]);
  assert.equal(validMessages([message])[0]?.permissions, undefined);
});
