import assert from "node:assert/strict";
import { test } from "node:test";
import {
  COUNT_DAYS,
  EVENTS,
  KEEP_DAYS,
  dayOf,
  isCountEvent,
  pruneBefore,
  summarize,
} from "./event-counts.ts";

const NOW = Date.parse("2026-12-18T12:00:00Z");

test("only the listed events are counted", () => {
  for (const event of Object.keys(EVENTS)) assert.ok(isCountEvent(event));
  assert.ok(!isCountEvent("toString"));
  assert.ok(!isCountEvent("page-view"));
  assert.ok(!isCountEvent(12));
});

test("a day is the UTC date", () => {
  assert.equal(dayOf(Date.parse("2026-12-18T23:59:59Z")), "2026-12-18");
  assert.equal(dayOf(Date.parse("2026-12-19T00:00:00Z")), "2026-12-19");
});

test("the summary totals the last 30 days by event, and how often an example leads on", () => {
  const summary = summarize(
    [
      { day: "2026-12-18", event: "example-home", n: 6 },
      { day: "2026-12-17", event: "example-home", n: 4 },
      { day: "2026-12-18", event: "example-check", n: 10 },
      { day: "2026-12-18", event: "check-after-example", n: 5 },
      { day: "2026-12-17", event: "add-after-example", n: 2 },
      { day: "2026-11-01", event: "example-home", n: 99 },
      { day: "2026-12-18", event: "something-else", n: 7 },
    ],
    NOW,
  );
  assert.equal(summary.days, COUNT_DAYS);
  assert.equal(summary.since, "2026-11-19");
  assert.equal(summary.events["example-home"].total, 10);
  assert.deepEqual(summary.events["example-home"].byDay, { "2026-12-18": 6, "2026-12-17": 4 });
  assert.equal(summary.events["check-after-example"].total, 5);
  assert.equal(summary.followThrough, 0.25);
  assert.equal(summary.events["add-after-example"].total, 2);
  assert.equal(summary.addThrough, 0.1);
  assert.ok(!("something-else" in summary.events));
});

test("before any example is opened there is no follow-through to speak of", () => {
  assert.equal(summarize([], NOW).followThrough, null);
  assert.equal(summarize([], NOW).addThrough, null);
});

test("counts are kept a year: days before the same date last year are deleted", () => {
  assert.equal(KEEP_DAYS, 365);
  assert.equal(pruneBefore(NOW), "2025-12-18");
  assert.ok(pruneBefore(NOW) < summarize([], NOW).since, "never deletes a day the page shows");
});
