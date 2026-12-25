import assert from "node:assert/strict";
import { test } from "node:test";
import { isReadTool, parseCall, partitionCalls, runBatch } from "./parallel.ts";

test("read tools batch; edits stay serial", () => {
  assert.equal(isReadTool("grep"), true);
  assert.equal(isReadTool("propose_edit"), false);
  const calls = [
    { id: "1", name: "grep", args: {} },
    { id: "2", name: "read_file", args: {} },
    { id: "3", name: "propose_edit", args: {} },
    { id: "4", name: "read_file", args: {} },
  ];
  const batches = partitionCalls(calls);
  assert.equal(batches.length, 3);
  assert.deepEqual(
    batches.map((b) => b.map((c) => c.name)),
    [["grep", "read_file"], ["propose_edit"], ["read_file"]],
  );
});

test("parseCall survives bad json", () => {
  const call = parseCall({ id: "x", function: { name: "grep", arguments: "{not json" } });
  assert.equal(call.name, "grep");
  assert.deepEqual(call.args, {});
});

const reads = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: String(i), name: "read_file", args: {} }));

test("waiting work gets a turn between quick calls", async (t) => {
  t.mock.method(performance, "now", () => 0);
  let turns = 0;
  const quick = await runBatch(
    reads(50),
    async () => {
      setImmediate(() => turns++);
      return turns;
    },
    () => false,
  );
  assert.deepEqual(
    quick,
    Array.from({ length: 50 }, (_, i) => i),
  );
  assert.equal(turns, 50);
});

test("slow calls yield a tenth of their time, capped at 100 ms", async (t) => {
  // Check the delay requested, independent of how many callbacks a busy runner can fit in it.
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  const timer = t.mock.method(globalThis, "setTimeout");
  for (const duration of [200, 2_000]) {
    await runBatch(
      reads(1),
      async () => {
        clock += duration;
      },
      () => false,
    );
  }
  assert.deepEqual(
    timer.mock.calls.map((call) => call.arguments[1]),
    [20, 100],
  );
});

test("the calls of a batch that wait for something run side by side, and answer in order", async () => {
  let last = () => {};
  const allStarted = new Promise<void>((resolve) => (last = resolve));
  const answers = await runBatch(
    reads(5),
    async (call) => {
      if (call.id === "4") last();
      await allStarted;
      return call.id;
    },
    () => false,
  );
  assert.deepEqual(answers, ["0", "1", "2", "3", "4"]);
});

test("a batch that is stopped starts no more calls", async () => {
  const ran: string[] = [];
  const answers = await runBatch(
    reads(5),
    async (call) => ran.push(call.id),
    () => ran.length === 2,
  );
  assert.equal(answers, null);
  assert.deepEqual(ran, ["0", "1"]);
});

test("a call that fails while others still start fails its batch, and no more than that", async () => {
  const ran: string[] = [];
  const batch = runBatch(
    reads(5),
    async (call) => {
      ran.push(call.id);
      if (call.id === "0") throw new Error("no such page");
    },
    () => false,
  );
  await assert.rejects(batch, /no such page/);
  assert.equal(ran.length, 5);
});
