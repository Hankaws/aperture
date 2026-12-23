import assert from "node:assert/strict";
import { test } from "node:test";
import { openWatch, routineOf, watchState } from "./routine.ts";

test("a morning look is the standing job, and a sentence that asks for work is not", () => {
  assert.deepEqual(routineOf("look this over every morning"), { kind: "morning" });
  assert.deepEqual(routineOf("Look the repository over every day."), { kind: "morning" });
  assert.deepEqual(routineOf("every morning, look this over"), { kind: "morning" });
  assert.equal(routineOf("look at the login every morning and fix the banner"), null);
});

test("tell me when a pull request is green waits for that one", () => {
  assert.deepEqual(routineOf("tell me when #12 is green"), { kind: "green", number: 12 });
  assert.deepEqual(routineOf("please let me know when 4 is green."), { kind: "green", number: 4 });
  assert.equal(routineOf("tell me when #12 is green and then fix the tests"), null);
});

test("a watch posts once", () => {
  const open = "I'll post here once.\n\n<!-- aperture-watch 12 -->";
  const done = "It's green.\n\n<!-- aperture-watch 12 done -->";
  assert.equal(watchState(open, 12), "open");
  assert.equal(watchState(done, 12), "done");
  assert.equal(watchState(done, 12), "done");
  assert.equal(openWatch([{ id: 1, body: open }, { id: 2, body: done }], 12), 1);
  assert.equal(openWatch([{ id: 2, body: done }], 12), null);
});
