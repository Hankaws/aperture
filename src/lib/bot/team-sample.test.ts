import assert from "node:assert/strict";
import { test } from "node:test";
import { BOT_ROLES } from "./roles.ts";
import {
  SAMPLE_ROLE_ASKS,
  SAMPLE_TEAM_BOT,
  sampleAnswer,
  sampleBotAs,
  sampleSuggestions,
  sampleTeamStream,
} from "./team-sample.ts";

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

test("every role adds its own question, answered its way, first among the suggestions", () => {
  assert.deepEqual(Object.keys(SAMPLE_ROLE_ASKS).sort(), BOT_ROLES.map((r) => r.id).sort());
  const plain = sampleSuggestions();
  assert.equal(plain.length, 4);
  for (const role of BOT_ROLES) {
    const own = SAMPLE_ROLE_ASKS[role.id]!;
    assert.deepEqual(sampleSuggestions(role.id), [own.asks, ...plain]);
    assert.equal(sampleAnswer(own.asks, role.id).text, own.text);
    assert.ok(own.looks.length > 0, `${role.id} looks at something first`);
    assert.ok(!plain.includes(own.asks), `${role.id}'s question is its own`);
  }
  assert.match(SAMPLE_ROLE_ASKS["reality-checker"]!.text, /^\*\*Needs work\.\*\*/);
  assert.match(SAMPLE_ROLE_ASKS["accessibility"]!.text, /3\.3\.1/);
});

test("a role's question is only answered while Iris works as that role", () => {
  const asks = SAMPLE_ROLE_ASKS["code-reviewer"]!.asks;
  assert.match(sampleAnswer(asks).text, /sample bot/);
  assert.match(sampleAnswer(asks, "test-keeper").text, /sample bot/);
  assert.match(sampleAnswer("Summarise the open issues", "code-reviewer").text, /^Three are open/);
});

test("Iris as a role takes on its focus and nothing else", () => {
  const role = BOT_ROLES[0]!;
  const as = sampleBotAs(role);
  assert.equal(as.personality, role.personality);
  assert.equal(as.id, SAMPLE_TEAM_BOT.id);
  assert.equal(sampleBotAs(null), SAMPLE_TEAM_BOT);
});

test("the role's answer streams like the others", async () => {
  const events = [];
  for await (const e of sampleTeamStream("Is #11 ready to merge?", 0, "reality-checker"))
    events.push(e);
  const done = events.at(-1);
  assert.ok(done?.type === "done" && done.reply.ok);
  assert.deepEqual(done.type === "done" && done.reply.ok ? done.reply.looked : [], ["#11", "CI"]);
});
