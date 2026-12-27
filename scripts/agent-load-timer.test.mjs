import assert from "node:assert/strict";
import test from "node:test";
import { pauseTimer } from "./agent-load-timer.mjs";

async function simulate(options) {
  let elapsed = 0;
  const faster = await pauseTimer({
    base: 3000,
    queued: 50,
    limit: 150,
    accelerated: false,
    active: () => 100,
    ...options,
    sleep: async (ms) => {
      elapsed += ms;
    },
  });
  return [elapsed, faster];
}

test("a full tick can shorten the next pause once, with headroom for 50 jobs", async () => {
  assert.deepEqual(await simulate({}), [1500, true]);
  assert.deepEqual(await simulate({ accelerated: true }), [3000, false]);
  assert.deepEqual(await simulate({ base: 1001 }), [501, true]);
});

test("partial, empty, disabled and already fast timers keep their base cadence", async () => {
  for (const options of [{ queued: 49 }, { queued: 0 }, { limit: 0 }])
    assert.deepEqual(await simulate(options), [3000, false]);
  assert.deepEqual(await simulate({ base: 999 }), [999, false]);
});

test("pressure delays acceleration but cannot block a normal tick", async () => {
  let calls = 0;
  assert.deepEqual(await simulate({ active: () => (++calls < 3 ? 101 : 100) }), [1700, true]);
  assert.deepEqual(await simulate({ active: () => 101, base: 3033 }), [3033, false]);
});
