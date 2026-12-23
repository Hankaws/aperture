import assert from "node:assert/strict";
import test from "node:test";
import { ProviderRefusal, retryDelay, withProviderRetry } from "./provider-retry.ts";

function refusal(status: number, after?: string) {
  return new ProviderRefusal(
    "busy",
    new Response(null, { status, headers: after ? { "retry-after": after } : {} }),
  );
}
test("only explicit overload refusals qualify, with bounded exponential backoff", () => {
  for (const status of [429, 503, 529]) {
    assert.equal(retryDelay(refusal(status), 0, 0, 60000, 0), 1000);
    assert.equal(retryDelay(refusal(status), 1, 0, 60000, 0), 2000);
    assert.equal(retryDelay(refusal(status), 2, 0, 60000, 0), null);
  }
  for (const error of [
    refusal(400),
    refusal(401),
    refusal(403),
    refusal(500),
    refusal(504),
    new Error("interrupted stream"),
    { status: 429 },
  ]) {
    assert.equal(retryDelay(error, 0, 0, 60000), null);
  }
});
test("respect Retry-After, malformed hints and the turn deadline", () => {
  assert.equal(retryDelay(refusal(429, "5"), 0, 0, 60000, 0), 5000);
  assert.equal(retryDelay(refusal(503, new Date(7000).toUTCString()), 0, 1000, 60000, 0), 6000);
  assert.equal(retryDelay(refusal(503, "later"), 0, 0, 60000), null);
  assert.equal(retryDelay(refusal(429, "50"), 0, 0, 60000), null);
  assert.equal(retryDelay(refusal(529), 0, 0, 20000), null);
});
test("each attempt repeats admission and a denied budget stops dispatch", async () => {
  let checks = 0,
    sends = 0;
  await assert.rejects(
    withProviderRetry(
      async () => {
        if (++checks === 2) throw new Error("budget");
        sends++;
        throw refusal(429);
      },
      Date.now() + 60000,
      undefined,
      undefined,
      async () => {},
    ),
    /budget/,
  );
  assert.equal(checks, 2);
  assert.equal(sends, 1);
});
test("stop after three attempts or return a recovered response", async () => {
  for (const recover of [true, false]) {
    let calls = 0;
    const work = withProviderRetry(
      async () => {
        if (++calls === 3 && recover) return "ok";
        throw refusal(503);
      },
      Date.now() + 60000,
      undefined,
      undefined,
      async () => {},
    );
    if (recover) assert.equal(await work, "ok");
    else await assert.rejects(work, ProviderRefusal);
    assert.equal(calls, 3);
  }
});
test("cancellation during backoff prevents another attempt", async () => {
  const ctrl = new AbortController();
  let calls = 0;
  await assert.rejects(
    withProviderRetry(
      async () => {
        calls++;
        throw refusal(529);
      },
      Date.now() + 60000,
      ctrl.signal,
      () => ctrl.abort(),
    ),
    { name: "AbortError" },
  );
  assert.equal(calls, 1);
});
