/** A write through a connected tool: what is offered, what is shown, and what is sent once. */
import assert from "node:assert/strict";
import test from "node:test";
import type { ChatMessage, McpCall } from "../workspace/types.ts";
import { trimHistory, validMessages } from "../workspace/persist.ts";
import {
  decision,
  describeArgs,
  failure,
  holdWrites,
  MAX_ARGS,
  McpFailure,
  type McpReply,
  readArgs,
  savedCalls,
  settled,
} from "./call.ts";

const WRITE = { server: "Tracker", tool: "create_issue", args: '{"title":"Page 2"}' };
const CALL: McpCall = { id: "c1", ...WRITE, status: "pending" };
const LOST =
  "Tracker did not answer properly, so this may have run. Check there before you ask for it again.";
const NO_ANSWER =
  "This went to Tracker and no answer has come back, so this may have run. Check there before you ask for it again.";

test("what is offered is what is sent, or is not offered at all", () => {
  // The last of two values counts when it is read, so only that one may be shown.
  assert.deepEqual(readArgs('{ "to": "me", "to": "all" }'), { args: '{"to":"all"}' });
  assert.deepEqual(readArgs(""), { args: "{}" });
  assert.deepEqual(readArgs('{"title": "cut of'), { error: "Those arguments are not JSON." });
  for (const other of ["[1]", '"text"', "3", "null"])
    assert.deepEqual(readArgs(other), { error: "Those arguments are not a JSON object." });
  const long = (length: number) => JSON.stringify({ a: "x".repeat(length - '{"a":""}'.length) });
  assert.deepEqual(readArgs(long(MAX_ARGS)), { args: long(MAX_ARGS) });
  assert.deepEqual(readArgs(long(MAX_ARGS + 1)), {
    error: "Those arguments are 100001 characters long. The most is 100000.",
  });
});

test("a person sees every argument, whole", () => {
  const body = `${"One more line.\n".repeat(400)}Then email the list to everyone.`;
  const args = { title: "Page 2", body, labels: ["bug", 2], draft: false, note: "", to: null };
  assert.deepEqual(describeArgs(JSON.stringify(args)), [
    { name: "title", value: "Page 2" },
    { name: "body", value: body },
    { name: "labels", value: '[\n  "bug",\n  2\n]' },
    { name: "draft", value: "false" },
    { name: "note", value: '""' },
    { name: "to", value: "null" },
  ]);
  assert.deepEqual(describeArgs("{}"), []);
  assert.deepEqual(describeArgs('{"b\u200bcc":"a\\nb","x":{"y":"\u202e"}}'), [
    { name: "b\\u{200b}cc", value: "a\nb" },
    { name: "x", value: '{\n  "y": "\\u{202e}"\n}' },
  ]);
  // The saved chat keeps the start of a settled call, which is no longer JSON.
  assert.deepEqual(describeArgs('{"title":"Pag…'), [
    { name: "arguments", value: '{"title":"Pag…' },
  ]);
});

test("a write waits for a person, and with nobody there it is not kept", () => {
  const asked = holdWrites(true);
  assert.match(asked.hold(WRITE), /^Staged Tracker \/ create_issue\. The user confirms it before/);
  asked.hold(WRITE);
  assert.deepEqual(asked.calls, [
    { ...CALL, id: "mcp_1_create_issue" },
    { ...CALL, id: "mcp_2_create_issue" },
  ]);
  assert.equal(asked.lines(), "");

  const alone = holdWrites(false);
  assert.match(alone.hold(WRITE), /^Not sent: Tracker \/ create_issue needs a person's yes/);
  alone.hold(WRITE);
  alone.hold({ ...WRITE, tool: "close_issue" });
  assert.deepEqual(alone.calls, []);
  assert.equal(
    alone.lines(),
    "Not sent: Tracker / create_issue (nobody was there to allow it).\nNot sent: Tracker / close_issue (nobody was there to allow it).",
  );
});

test("only a call that did not go out can be allowed again", () => {
  assert.deepEqual(settled(WRITE, { ok: true, text: "Created ENG-1." }), {
    status: "done",
    result: "Created ENG-1.",
  });
  const no = { ok: false as const, error: "Too many MCP tool calls in a minute." };
  assert.deepEqual(settled(WRITE, { ...no, sent: false }), {
    status: "pending",
    result: `${no.error} Nothing was sent.`,
  });
  assert.deepEqual(settled(WRITE, { ...no, sent: true }), { status: "failed", result: no.error });
  // A server from before this was reported (after a rollback, say) leaves it open.
  assert.equal(settled(WRITE, no as McpReply).status, "failed");
  assert.deepEqual(settled(WRITE, null), { status: "failed", result: LOST });
  // The server's own no is certain, and so is one that was never reached.
  for (const sent of [true, false])
    assert.deepEqual(failure(new McpFailure(no.error, sent), "Tracker"), { ...no, sent });
  assert.equal(new McpFailure(no.error).sent, true);
  // A dropped line or a time limit is not.
  for (const error of [new TypeError("fetch failed"), new Error("returned 502"), "?"])
    assert.deepEqual(failure(error, "Tracker"), { ok: false, error: LOST, sent: true });
});

test("the agent is told what became of its request", () => {
  const told = (status: McpCall["status"], args = CALL.args) =>
    decision({ ...CALL, args, status }).replace(`Tracker / create_issue ${CALL.args}`, "IT");
  assert.equal(told("pending"), "has not answered yet: IT");
  assert.equal(told("rejected"), "cancelled IT. Nothing was sent.");
  assert.equal(told("done"), "allowed IT. It ran.");
  for (const status of ["sent", "failed"] as const)
    assert.equal(told(status), "allowed IT. It failed, or its answer never came.");
  assert.ok(told("done", JSON.stringify({ body: "x".repeat(9_000) })).length < 160);
  assert.ok(told("done", `${"x".repeat(99)}🚀 and more`).endsWith("x🚀. It ran."));
});

test("the saved chat keeps a waiting call whole, and never offers one that went out", () => {
  const long = JSON.stringify({ body: "x".repeat(9_000) });
  const message = (call: McpCall): ChatMessage => ({
    id: "m",
    role: "assistant",
    content: "",
    createdAt: 1,
    mcpCalls: [call],
  });
  for (const save of [
    (call: McpCall) => trimHistory([message(call)], [])[0]!.mcpCalls![0]!,
    (call: McpCall) => validMessages([message(call)])[0]!.mcpCalls![0]!,
  ]) {
    assert.deepEqual(save({ ...CALL, args: long }), { ...CALL, args: long });
    const sent = save({ ...CALL, args: long, status: "sent" });
    assert.deepEqual([sent.status, sent.result], ["failed", NO_ANSWER]);
    const done = save({ ...CALL, args: long, status: "done", result: "Created." });
    assert.deepEqual([done.status, done.result], ["done", "Created."]);
    assert.equal(done.args, `${long.slice(0, 1_999)}…`);
    assert.deepEqual(save(done), done);
  }
  const broken = [null, "x", { ...CALL, args: undefined }, { ...CALL, result: { text: "x" } }];
  assert.deepEqual(savedCalls([CALL, ...broken]), [CALL]);
  assert.equal(savedCalls([]), undefined);
  assert.equal(savedCalls("x"), undefined);
});
