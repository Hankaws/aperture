import assert from "node:assert/strict";
import test from "node:test";
import { ProviderFailure, ProviderRefusal } from "./provider-failure.ts";
import { retryDelay, retryingHost, withProviderRetry } from "./provider-retry.ts";

function refusal(status: number, after?: string) {
  return new ProviderRefusal(
    "busy",
    new Response(null, { status, headers: after ? { "retry-after": after } : {} }),
  );
}
test("only failures that cost nothing and may pass are retried, with bounded backoff", () => {
  const passing = [429, 500, 502, 503, 529].map((status) => refusal(status));
  for (const error of [...passing, new ProviderFailure("unreachable", "no such host")]) {
    assert.equal(retryDelay(error, 0, 0, 60000, 0), 1000);
    assert.equal(retryDelay(error, 1, 0, 60000, 0), 2000);
    assert.equal(retryDelay(error, 2, 0, 60000, 0), null);
  }
  for (const error of [
    ...[400, 401, 402, 403, 404, 408, 413, 422, 504, 524].map((status) => refusal(status)),
    new ProviderFailure("broken", "interrupted stream"),
    new Error("interrupted stream"),
    { status: 429 },
  ]) {
    assert.equal(retryDelay(error, 0, 0, 60000), null);
  }
});
test("respect Retry-After, malformed hints and the turn deadline", () => {
  assert.equal(retryDelay(refusal(429, "5"), 0, 0, 60000, 0), 5000);
  assert.equal(retryDelay(refusal(429, "7.5"), 0, 0, 60000, 0), 7500);
  assert.equal(retryDelay(refusal(503, new Date(7000).toUTCString()), 0, 1000, 60000, 0), 6000);
  assert.equal(retryDelay(refusal(503, "later"), 0, 0, 60000), null);
  assert.equal(retryDelay(refusal(429, "50"), 0, 0, 60000), null);
  assert.equal(retryDelay(refusal(529), 0, 0, 20000), null);
  // A run in the person's browser has no deadline, and does not wait longer than a minute.
  assert.equal(retryDelay(refusal(429, "50"), 0, 0, null, 0), 50000);
  assert.equal(retryDelay(refusal(429, "90"), 0, 0, null, 0), null);
});
test("a provider that asks not to be tried again is not", () => {
  const told = (headers: Record<string, string>) =>
    new ProviderRefusal("overloaded", new Response(null, { status: 529, headers }));
  assert.equal(retryDelay(told({ "x-should-retry": "false" }), 0, 0, 60000), null);
  assert.equal(retryDelay(told({ "x-should-retry": "true" }), 0, 0, 60000, 0), 1000);
});
test("Google's wait comes in the body", () => {
  const body = {
    error: {
      code: 429,
      message: "Quota exceeded",
      details: [
        { "@type": "type.googleapis.com/google.rpc.Help" },
        { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "6.4s" },
      ],
    },
  };
  const busy = new ProviderRefusal("quota", new Response(null, { status: 429 }), [body]);
  assert.equal(retryDelay(busy, 0, 0, 60000, 0), 7000);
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

test("Stop discards late model results and suppresses retry messages", async () => {
  for (const fail of [false, true]) {
    const ctrl = new AbortController();
    const notices: string[] = [];
    await assert.rejects(
      withProviderRetry(
        async () => {
          ctrl.abort();
          if (fail) throw refusal(503);
          return "late";
        },
        null,
        ctrl.signal,
        (message) => notices.push(message),
      ),
      { name: "AbortError" },
    );
    assert.deepEqual(notices, []);
  }
});

test("a streaming provider cannot emit more text after Stop", async () => {
  const ctrl = new AbortController();
  const seen: string[] = [];
  const host = retryingHost(
    {
      complete: async () => ({ content: "" }),
      completeStreaming: async (_cfg, _messages, _tools, send) => {
        send("first");
        ctrl.abort();
        send("late");
        return { content: "late" };
      },
    },
    null,
  );
  await assert.rejects(
    host.completeStreaming(
      { provider: "grok", apiKey: "test" },
      [],
      false,
      (text) => seen.push(text),
      ctrl.signal,
    ),
    { name: "AbortError" },
  );
  assert.deepEqual(seen, ["first"]);
});

test("a completed stream ignores callbacks arriving after its result", async () => {
  const seen: string[] = [];
  let late: (text: string) => void = () => {};
  const host = retryingHost(
    {
      complete: async () => ({ content: "" }),
      completeStreaming: async (_cfg, _messages, _tools, send) => {
        late = send;
        send("done");
        return { content: "done" };
      },
    },
    null,
  );
  await host.completeStreaming({ provider: "grok", apiKey: "test" }, [], false, (text) =>
    seen.push(text),
  );
  late("stale");
  assert.deepEqual(seen, ["done"]);
});

test("a transient error after visible output continues once and does not replay it", async () => {
  const seen: string[] = [];
  let attempts = 0;
  const host = retryingHost(
    {
      complete: async () => ({ content: "" }),
      completeStreaming: async (_cfg, messages, _tools, send) => {
        attempts++;
        if (attempts === 1) {
          send("partial");
          throw new ProviderFailure("unreachable", "connection lost");
        }
        assert.equal(
          messages.some((message) => message.role === "assistant" && message.content === "partial"),
          true,
        );
        send(" rest");
        return { content: " rest" };
      },
    },
    null,
    undefined,
    async () => {},
  );
  const result = await host.completeStreaming(
    { provider: "grok", apiKey: "test" },
    [],
    false,
    (text) => seen.push(text),
  );
  assert.equal(attempts, 2);
  assert.deepEqual(seen, ["partial", " rest"]);
  assert.equal(result.content, "partial rest");
});

test("a continuation that also stops is not asked again", async () => {
  const seen: string[] = [];
  let attempts = 0;
  const host = retryingHost(
    {
      complete: async () => ({ content: "" }),
      completeStreaming: async (_cfg, _messages, _tools, send) => {
        attempts++;
        send(attempts === 1 ? "partial" : " more");
        throw new ProviderFailure("unreachable", "connection lost");
      },
    },
    null,
    undefined,
    async () => {},
  );
  await assert.rejects(
    host.completeStreaming({ provider: "grok", apiKey: "test" }, [], false, (text) =>
      seen.push(text),
    ),
    { kind: "broken" },
  );
  assert.equal(attempts, 2);
  assert.deepEqual(seen, ["partial", " more"]);
});

test("a retry before output ignores late text from the failed attempt", async () => {
  let previous: ((text: string) => void) | undefined;
  const seen: string[] = [];
  const host = retryingHost(
    {
      complete: async () => ({ content: "" }),
      completeStreaming: async (_cfg, _messages, _tools, send) => {
        if (!previous) {
          previous = send;
          throw refusal(503);
        }
        previous("stale");
        send("fresh");
        return { content: "fresh" };
      },
    },
    null,
  );
  await host.completeStreaming({ provider: "grok", apiKey: "test" }, [], false, (text) =>
    seen.push(text),
  );
  assert.deepEqual(seen, ["fresh"]);
});

test("partial output prevents fallback even for a second-model-only failure", async () => {
  let attempts = 0;
  const host = retryingHost(
    {
      complete: async () => ({ content: "" }),
      completeStreaming: async (_cfg, _messages, _tools, send) => {
        attempts++;
        send("partial");
        throw new ProviderFailure("credit", "quota reached");
      },
    },
    null,
    undefined,
    async () => {},
  );
  await assert.rejects(
    host.completeStreaming({ provider: "grok", apiKey: "test" }, [], false, () => {}),
    { kind: "broken" },
  );
  assert.equal(attempts, 1);
});

for (const chunks of [["par", "tial rest"], ["par", "rot"], ["par"], [" rest"]]) {
  test(`resumed stream matches the saved answer for ${JSON.stringify(chunks)}`, async () => {
    const seen: string[] = [];
    let late: ((text: string) => void) | undefined;
    const host = retryingHost(
      {
        complete: async () => ({ content: "" }),
        completeStreaming: async (_cfg, messages, _tools, send) => {
          if (!messages.length) {
            send("partial");
            throw new ProviderFailure("unreachable", "connection lost");
          }
          late = send;
          chunks.forEach(send);
          return { content: chunks.join("") };
        },
      },
      null,
      undefined,
      async () => {},
    );
    const result = await host.completeStreaming(
      { provider: "grok", apiKey: "test" },
      [],
      false,
      (text) => seen.push(text),
    );
    assert.equal(seen.join(""), result.content);
    late?.("stale");
    assert.equal(seen.join(""), result.content);
  });
}

test("a delayed continuation checks the step budget again before sending", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000000 });
  let calls = 0;
  const host = retryingHost(
    {
      complete: async () => ({ content: "" }),
      completeStreaming: async (_cfg, _messages, _tools, send) => {
        calls++;
        send("partial");
        throw new ProviderFailure("unreachable", "connection lost");
      },
    },
    Date.now() + 30000,
    undefined,
    async () => {
      t.mock.timers.tick(15000);
    },
  );
  await assert.rejects(
    host.completeStreaming({ provider: "grok", apiKey: "test" }, [], false, () => {}),
    /time left/,
  );
  assert.equal(calls, 1);
});
