import assert from "node:assert/strict";
import { test } from "node:test";
import {
  countCheck,
  failureOf,
  filesBucket,
  outcomeEvents,
  runtimeBucket,
} from "./check-funnel.ts";
import { CHECK_FUNNEL_EVENTS, EVENTS, isCountEvent, summarize } from "./event-counts.ts";
import { countEventInput } from "./security/inputs.ts";
import { limitedResult } from "./github/read-limit.ts";

const NOW = Date.parse("2026-12-18T12:00:00Z");
const ok = (verdict: "red" | "look" | "clear", changedFiles: number) => ({
  ok: true as const,
  verdict,
  pull: { changedFiles },
});

test("every /check funnel event is listed, and the browser cannot send one", () => {
  assert.deepEqual(Object.keys(CHECK_FUNNEL_EVENTS).sort(), [
    "check_completed_clear",
    "check_completed_look",
    "check_completed_red",
    "check_failed_bad_link",
    "check_failed_error",
    "check_failed_large",
    "check_failed_limited",
    "check_failed_missing",
    "check_failed_timeout",
    "check_files_1_5",
    "check_files_6_20",
    "check_files_gt20",
    "check_ms_15_60s",
    "check_ms_5_15s",
    "check_ms_gte60s",
    "check_ms_lt5s",
    "check_submitted",
  ]);
  for (const event of Object.keys(CHECK_FUNNEL_EVENTS)) {
    assert.ok(!isCountEvent(event));
    assert.ok(!countEventInput.safeParse({ event }).success, event);
  }
  for (const event of Object.keys(EVENTS)) assert.ok(countEventInput.safeParse({ event }).success);
});

test("a result that came back is counted by its verdict, with runtime and file buckets", () => {
  assert.deepEqual(outcomeEvents(ok("red", 3), 1_200), [
    "check_ms_lt5s",
    "check_completed_red",
    "check_files_1_5",
  ]);
  assert.deepEqual(outcomeEvents(ok("look", 6), 5_000), [
    "check_ms_5_15s",
    "check_completed_look",
    "check_files_6_20",
  ]);
  assert.deepEqual(outcomeEvents(ok("clear", 21), 60_000), [
    "check_ms_gte60s",
    "check_completed_clear",
    "check_files_gt20",
  ]);
  assert.deepEqual(outcomeEvents(ok("clear", 0), 15_000), [
    "check_ms_15_60s",
    "check_completed_clear",
  ]);
});

test("runtime and changed-file buckets meet at their edges", () => {
  assert.equal(runtimeBucket(4_999), "check_ms_lt5s");
  assert.equal(runtimeBucket(5_000), "check_ms_5_15s");
  assert.equal(runtimeBucket(14_999), "check_ms_5_15s");
  assert.equal(runtimeBucket(15_000), "check_ms_15_60s");
  assert.equal(runtimeBucket(59_999), "check_ms_15_60s");
  assert.equal(runtimeBucket(60_000), "check_ms_gte60s");
  assert.equal(filesBucket(0), null);
  assert.equal(filesBucket(1), "check_files_1_5");
  assert.equal(filesBucket(5), "check_files_1_5");
  assert.equal(filesBucket(6), "check_files_6_20");
  assert.equal(filesBucket(20), "check_files_6_20");
  assert.equal(filesBucket(21), "check_files_gt20");
});

test("each way a check fails is counted by its reason", () => {
  const failed = (error: string, limited?: true) =>
    outcomeEvents({ ok: false, error, ...(limited ? { limited } : {}) }, 2_000).slice(1);
  assert.deepEqual(
    failed(
      "GitHub shows no public pull request #9 in acme/app. Private repositories cannot be checked here: add Agent Check to them instead.",
    ),
    ["check_failed_missing"],
  );
  assert.deepEqual(
    failed(
      "This pull request's diff is too big to read here. Agent Check reads any size in the repository's own CI.",
    ),
    ["check_failed_large"],
  );
  assert.deepEqual(
    failed("Could not read that pull request from GitHub. Try again in a moment.", true),
    ["check_failed_limited"],
  );
  for (const reader of ["account", "site", "none"] as const)
    assert.deepEqual(failed(limitedResult(reader).error), ["check_failed_limited"], reader);
  assert.deepEqual(
    failed(
      "This pull request takes too long to check here. Agent Check reads any size in the repository's own CI.",
    ),
    ["check_failed_timeout"],
  );
  assert.deepEqual(failed("Could not read that pull request from GitHub. Try again in a moment."), [
    "check_failed_error",
  ]);
  assert.deepEqual(
    failed("Many pull requests are being checked here right now. Try again in a minute."),
    ["check_failed_error"],
  );
  assert.equal(failureOf({ error: "" }), "error");
  assert.deepEqual(outcomeEvents({ ok: false, error: "" }, 100, "error"), [
    "check_ms_lt5s",
    "check_failed_error",
  ]);
});

test("counting never throws: a count that cannot be kept is dropped", async () => {
  const written: string[][] = [];
  await countCheck(["check_submitted"], async (events) => {
    written.push([...events]);
  });
  assert.deepEqual(written, [["check_submitted"]]);
  await assert.doesNotReject(
    countCheck(["check_submitted"], async () => {
      throw new Error("no database");
    }),
  );
  await assert.doesNotReject(
    countCheck(["check_submitted"], () => {
      throw new Error("thrown before a promise");
    }),
  );
  await countCheck([], async () => assert.fail("nothing to count"));
});

test("the summary shows the /check funnel, and drop-off is submitted less completed and failed", () => {
  const row = (event: string, n: number) => ({ day: "2026-12-18", event, n });
  const summary = summarize(
    [
      row("check_submitted", 20),
      row("check_completed_red", 2),
      row("check_completed_look", 3),
      row("check_completed_clear", 9),
      row("check_failed_missing", 1),
      row("check_failed_large", 1),
      row("check_failed_limited", 1),
      row("check_failed_bad_link", 4),
    ],
    NOW,
  );
  assert.equal(summary.events.check_submitted.total, 20);
  assert.equal(summary.events.check_completed_clear.byDay["2026-12-18"], 9);
  // 20 - (2 + 3 + 9) - (1 + 1 + 1); the 4 bad links were never submitted.
  assert.equal(summary.checkDropOff, 3);
  assert.equal(summarize([], NOW).checkDropOff, 0);
});
