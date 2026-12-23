import assert from "node:assert/strict";
import test from "node:test";
import type { Completion } from "./complete.server.ts";
import type { LoopHost } from "./loop.ts";
import { ProviderRefusal } from "./provider-failure.ts";
import { spendingHost } from "./spending.ts";

test("a run costs once the model answers or is cut off, not when it is refused", async () => {
  const spent = async (send: () => Promise<Completion>) => {
    let calls = 0;
    const host = spendingHost({ complete: send, completeStreaming: send } as LoopHost, () => {
      calls += 1;
    });
    const cfg = { provider: "grok" as const, apiKey: "k" };
    const ends = [
      await host.complete(cfg, [], false).then(
        () => "answered",
        (error: Error) => error.message,
      ),
      await host
        .completeStreaming(cfg, [], false, () => {})
        .then(
          () => "answered",
          (error: Error) => error.message,
        ),
    ];
    return { calls, ends };
  };
  assert.deepEqual(await spent(async () => ({ content: "Done." })), {
    calls: 2,
    ends: ["answered", "answered"],
  });
  assert.deepEqual(await spent(() => Promise.reject(new Error("aborted"))), {
    calls: 2,
    ends: ["aborted", "aborted"],
  });
  const refusal = new ProviderRefusal("bad key", new Response(null, { status: 401 }));
  assert.deepEqual(await spent(() => Promise.reject(refusal)), {
    calls: 0,
    ends: ["bad key", "bad key"],
  });
});
