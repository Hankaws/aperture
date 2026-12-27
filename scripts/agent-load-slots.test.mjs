import test from "node:test";
import assert from "node:assert/strict";
import { modelSlots } from "./agent-load-slots.mjs";

test("a released slot goes to the oldest caller and cannot be released twice", async () => {
  const slots = modelSlots(1);
  const signal = new AbortController().signal;
  const first = await slots.acquire(signal);
  const second = slots.acquire(signal);
  const third = slots.acquire(signal);
  assert.equal(slots.waiting, 2);
  first();
  first();
  assert.equal(slots.waiting, 1);
  (await second)();
  (await third)();
  assert.equal(slots.waiting, 0);
});

test("cancelled requests never consume a waiting slot", async () => {
  const slots = modelSlots(1);
  const first = await slots.acquire(new AbortController().signal);
  const c = new AbortController();
  const pending = slots.acquire(c.signal);
  c.abort();
  assert.equal(await pending, null);
  assert.equal(await slots.acquire(c.signal), null);
  assert.equal(slots.waiting, 0);
  first();
  (await slots.acquire(new AbortController().signal))();
});

test("a burst stays inside the limit and zero leaves it unlimited", async () => {
  for (const limit of [0, 1, 5]) {
    const slots = modelSlots(limit);
    let active = 0,
      peak = 0;
    await Promise.all(
      Array.from({ length: 50 }, async () => {
        const release = await slots.acquire(new AbortController().signal);
        peak = Math.max(peak, ++active);
        await Promise.resolve();
        active--;
        release();
      }),
    );
    assert.equal(peak, limit || 50);
    assert.equal(slots.waiting, 0);
  }
  for (const n of [-1, 1.5, Infinity, NaN]) assert.throws(() => modelSlots(n), RangeError);
});
