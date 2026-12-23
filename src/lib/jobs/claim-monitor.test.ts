import assert from "node:assert/strict";
import test from "node:test";
import { monitorClaim } from "./claim-monitor.ts";

test("a missing or replaced claim aborts a remote worker, including a failed verification", async () => {
  for (const query of [
    async () => false,
    async () => {
      throw new Error("offline");
    },
  ]) {
    const controller = new AbortController();
    const monitor = monitorClaim(controller, query, 10000);
    try {
      assert.equal(await monitor.check(), false);
      assert.equal(controller.signal.aborted, true);
      assert.equal(await monitor.check(), false);
    } finally {
      monitor.release();
    }
  }
});

test("concurrent checks share one query and release fences a late result", async () => {
  const controller = new AbortController();
  let calls = 0;
  let resolve!: (alive: boolean) => void;
  const monitor = monitorClaim(
    controller,
    () => {
      calls++;
      return new Promise<boolean>((done) => {
        resolve = done;
      });
    },
    10000,
  );
  const first = monitor.check();
  const second = monitor.check();
  assert.equal(calls, 1);
  assert.equal(first, second);
  monitor.release();
  resolve(true);
  assert.equal(await first, false);
  assert.equal(await monitor.check(), false);
  assert.equal(controller.signal.aborted, false);
});

test("polls revoke a running claim and do not continue after abort", async () => {
  const controller = new AbortController();
  let calls = 0;
  const monitor = monitorClaim(controller, async () => ++calls === 1, 1);
  try {
    const revoked = new Promise<void>((resolve) =>
      controller.signal.addEventListener("abort", () => resolve(), { once: true }),
    );
    assert.equal(await monitor.check(), true);
    await revoked;
    assert.equal(calls, 2);
    assert.equal(await monitor.check(), false);
  } finally {
    monitor.release();
  }
});
