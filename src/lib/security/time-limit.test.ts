import assert from "node:assert/strict";
import { test } from "node:test";
import { quickly } from "../test-helpers.ts";
import { stretch, timeLeft, within } from "./time-limit.ts";

function busy(ms: number): string {
  const until = performance.now() + ms;
  while (performance.now() < until);
  return "done";
}

test("within gives what the work gives, whatever that is", () => {
  const time = stretch(5_000);
  assert.deepEqual(
    within(time, () => busy(1)),
    { value: "done" },
  );
  assert.deepEqual(
    within(time, () => null),
    { value: null },
  );
  const same = {};
  assert.equal(within(time, () => same)?.value, same);
  assert.throws(
    () =>
      within(time, () => {
        throw new RangeError("too deep");
      }),
    new RangeError("too deep"),
  );
});

test("work is stopped when the time is over, and nothing after it starts", () => {
  const time = stretch(100);
  let ended = false;
  quickly(() =>
    assert.equal(
      within(time, () => {
        try {
          busy(60_000);
        } finally {
          ended = true;
        }
      }),
      null,
    ),
  );
  assert.equal(ended, false, "not even its own clean-up runs");
  assert.ok(timeLeft(time) <= 0);
  assert.equal(
    within(time, () => assert.fail("no time left")),
    null,
  );
  assert.deepEqual(
    within(stretch(5_000), () => busy(1)),
    { value: "done" },
  );
});

test("the time is over once work was stopped for it, every time", () => {
  for (let i = 0; i < 100; i++) {
    const time = stretch(3 + i / 100);
    assert.equal(
      within(time, () => busy(60_000)),
      null,
    );
    assert.ok(timeLeft(time) <= 0, `${timeLeft(time)} ms left`);
  }
});

test("one limit inside another: the one that ends first counts", () => {
  quickly(() => {
    const inner = within(stretch(30_000), () => [within(stretch(50), () => busy(60_000)), busy(1)]);
    assert.deepEqual(inner, { value: [null, "done"] });
    const outer = within(stretch(50), () => [within(stretch(30_000), () => busy(60_000)), busy(1)]);
    assert.equal(outer, null);
  });
});

test("a VM timeout exhausts its stretch even if the clock still shows time", (t) => {
  t.mock.method(performance, "now", () => 100);
  const time = stretch(20);
  const end = Date.now() + 2000;
  assert.equal(
    within(time, () => {
      while (Date.now() < end);
    }),
    null,
  );
  assert.ok(timeLeft(time) <= 0);
  assert.equal(
    within(time, () => assert.fail("started again")),
    null,
  );
});
