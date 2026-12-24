import assert from "node:assert/strict";
import test from "node:test";
import type { Completion } from "./complete.server.ts";
import { NO_IMAGES_ERROR } from "./images.ts";
import type { LoopHost } from "./loop.ts";
import { ProviderFailure, ProviderRefusal } from "./provider-failure.ts";
import { spendingHost } from "./spending.ts";

/** How often a run was counted when both of its calls end as `send` does. */
async function counted(send: () => Promise<Completion>) {
  let calls = 0;
  const host = spendingHost({ complete: send, completeStreaming: send } as LoopHost, () => {
    calls += 1;
  });
  const cfg = { provider: "grok" as const, apiKey: "k" };
  const ends = await Promise.allSettled([
    host.complete(cfg, [], false),
    host.completeStreaming(cfg, [], false, () => {}),
  ]);
  return { calls, ends: ends.map((end) => end.status) };
}

test("a run costs once the model answers or is cut off", async () => {
  assert.deepEqual(await counted(async () => ({ content: "Done." })), {
    calls: 2,
    ends: ["fulfilled", "fulfilled"],
  });
  assert.deepEqual(await counted(() => Promise.reject(new Error("aborted"))), {
    calls: 2,
    ends: ["rejected", "rejected"],
  });
});

test("a call the provider refused, or that was never sent, costs nothing", async () => {
  const refusal = new ProviderRefusal("bad key", new Response(null, { status: 401 }));
  for (const error of [refusal, new ProviderFailure("request", NO_IMAGES_ERROR)])
    assert.deepEqual(await counted(() => Promise.reject(error)), {
      calls: 0,
      ends: ["rejected", "rejected"],
    });
});
