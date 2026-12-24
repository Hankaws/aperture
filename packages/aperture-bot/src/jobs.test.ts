import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTINUE_MS, LOOK_TASK, continueLook } from "./jobs.ts";

test("a look-over that starts again within fifteen minutes continues from the last one", () => {
  const now = Date.parse("2026-12-24T12:00:00.000Z");
  const recent = new Date(now - CONTINUE_MS + 1000).toISOString();
  const old = new Date(now - CONTINUE_MS - 1000).toISOString();
  const next = continueLook(LOOK_TASK, { body: "Main is green. <!--sig-->", at: recent }, now);
  assert.match(next, /Continue from the last look-over/);
  assert.match(next, /Main is green/);
  assert.doesNotMatch(next, /sig/);
  assert.equal(continueLook(LOOK_TASK, { body: "Main is green.", at: old }, now), LOOK_TASK);
  assert.equal(continueLook(LOOK_TASK, null, now), LOOK_TASK);
});
