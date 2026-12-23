import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { finishAfterHangUp } from "./keep-alive.server.ts";

const CONTEXT = Symbol.for("@vercel/request-context");
const host = globalThis as Record<symbol, unknown>;

describe("a streamed answer that is cut off", () => {
  afterEach(() => {
    delete host[CONTEXT];
  });

  it("keeps the function alive until the run has cleaned up", async () => {
    const kept: Promise<unknown>[] = [];
    host[CONTEXT] = { get: () => ({ waitUntil: (work: Promise<unknown>) => kept.push(work) }) };
    let release = () => {};
    let told = false;
    const stream = finishAfterHangUp(async (controller) => {
      controller.enqueue(new TextEncoder().encode("Working on it"));
      await new Promise<void>((resolve) => (release = resolve));
      told = true;
    });
    const reader = stream.getReader();
    assert.equal(new TextDecoder().decode((await reader.read()).value), "Working on it");
    await reader.cancel();
    assert.equal(kept.length, 1);
    assert.equal(told, false);
    release();
    await kept[0];
    assert.equal(told, true);
  });
});
