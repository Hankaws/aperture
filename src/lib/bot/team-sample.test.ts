import assert from "node:assert/strict";
import { test } from "node:test";
import { sampleAnswer, sampleTeamStream } from "./team-sample.ts";

test("each suggestion has its recorded answer, however it is typed", () => {
  const broken = sampleAnswer("What's broken right now?");
  assert.match(broken.text, /issue #12/);
  assert.deepEqual(
    broken.looks.map((l) => l.doing),
    ["Checking CI", "Reading #12"],
  );
  assert.equal(sampleAnswer("whats broken right now").text, broken.text);
  assert.match(sampleAnswer("Summarise the open issues").text, /^Three are open/);
  assert.match(sampleAnswer("How did your recent tasks go?").text, /^Two this week/);
  assert.match(sampleAnswer("Fix the newest bug report").text, /slice\(start, start \+ pageSize\)/);
});

test("anything else says it is a sample and points to GitHub", () => {
  const other = sampleAnswer("Write me a poem");
  assert.deepEqual(other.looks, []);
  assert.match(other.text, /sample bot/);
  assert.match(other.text, /Connect GitHub/);
});

test("the stream reads, writes the answer in pieces, then ends with the whole reply", async () => {
  const events = [];
  for await (const event of sampleTeamStream("Summarise the open issues", 0)) events.push(event);
  assert.deepEqual(events[0], { type: "look", line: "Looking at open issues and pull requests" });
  const written = events.flatMap((e) => (e.type === "text" ? [e.text] : [])).join("");
  const done = events.at(-1);
  assert.equal(done?.type, "done");
  assert.ok(done?.type === "done" && done.reply.ok);
  assert.equal(done.type === "done" && done.reply.ok ? done.reply.reply : "", written);
  assert.ok(events.filter((e) => e.type === "text").length > 5);
  assert.deepEqual(done.type === "done" && done.reply.ok ? done.reply.looked : [], ["open issues"]);
});
