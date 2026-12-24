import assert from "node:assert/strict";
import { test } from "node:test";
import {
  errorInReply,
  failureOf,
  nextFor,
  ProviderRefusal,
  replyLost,
  type FailureKind,
} from "./provider-failure.ts";
import { providerSaid } from "./provider-error.ts";

/** What each provider documents for an account, a key, a request or a service that is in trouble. */
const REFUSALS: Array<[who: string, status: number, body: unknown, kind: FailureKind]> = [
  [
    "OpenAI",
    429,
    { error: { message: "Rate limit reached", code: "rate_limit_exceeded" } },
    "busy",
  ],
  [
    "OpenAI",
    429,
    { error: { message: "You exceeded your current quota", code: "insufficient_quota" } },
    "credit",
  ],
  ["OpenAI", 401, { error: { message: "Incorrect API key", code: "invalid_api_key" } }, "key"],
  ["OpenAI", 500, { error: { message: "The server had an error", type: "server_error" } }, "fault"],
  ["OpenAI", 503, { error: { message: "Slow down" } }, "busy"],
  ["Anthropic", 529, { error: { type: "overloaded_error", message: "Overloaded" } }, "busy"],
  ["Anthropic", 500, { error: { type: "api_error", message: "Internal server error" } }, "fault"],
  ["Anthropic", 504, { error: { type: "timeout_error", message: "Timed out" } }, "timeout"],
  ["Anthropic", 402, { error: { type: "billing_error", message: "Payment issue" } }, "credit"],
  ["Anthropic", 413, { error: { type: "request_too_large", message: "Too large" } }, "request"],
  [
    "Anthropic",
    429,
    {
      error: {
        type: "rate_limit_error",
        message: "Limit reached",
        details: { error_code: "enforced_spend_limit_reached" },
      },
    },
    "credit",
  ],
  [
    "Anthropic",
    400,
    {
      error: {
        type: "invalid_request_error",
        message: "Your credit balance is too low to access the Anthropic API.",
      },
    },
    "credit",
  ],
  [
    "Anthropic",
    400,
    { error: { type: "invalid_request_error", message: "messages: too long" } },
    "request",
  ],
  // Google's words for a limit per minute. It wraps its errors in a list.
  [
    "Gemini",
    429,
    [{ error: { code: 429, message: "You exceeded your current quota", status: "EXHAUSTED" } }],
    "busy",
  ],
  ["Gemini", 503, [{ error: { code: 503, message: "The model is overloaded." } }], "busy"],
  ["DeepSeek", 402, { error: { message: "Insufficient Balance" } }, "credit"],
  ["xAI", 403, { error: "Your team doesn't have any credits yet." }, "credit"],
  ["xAI", 403, { error: "This key may not use this model." }, "key"],
  ["OpenRouter", 402, { error: { code: 402, message: "Requires more credits" } }, "credit"],
  ["OpenRouter", 502, { error: { code: 502, message: "Provider returned error" } }, "fault"],
  ["a gateway", 408, null, "timeout"],
  ["a gateway", 524, null, "timeout"],
  ["a server", 404, { error: { message: "model not found" } }, "request"],
  ["a server", 422, null, "request"],
];

for (const [who, status, body, kind] of REFUSALS)
  test(`${who} ${status} ${providerSaid(body)} is "${kind}"`, () => {
    const refusal = new ProviderRefusal(providerSaid(body), new Response(null, { status }), body);
    assert.equal(failureOf(refusal), kind);
    // A refusal is an answer. Only a request the provider gave up on may have been worked on.
    assert.equal(nextFor(refusal).billed, kind === "timeout");
  });

test("what may have been charged for is not sent again, to this model or to another", () => {
  const kinds: FailureKind[] = ["timeout", "broken", "declined", "other"];
  for (const kind of kinds)
    assert.deepEqual(nextFor(Object.assign(replyLost({ who: "X", marksEnd: true }), { kind })), {
      again: false,
      second: false,
      billed: true,
    });
  // An error that nobody has looked at counts as the worst case.
  assert.equal(nextFor(new Error("?")).billed, true);
  assert.equal(nextFor(new Error("?")).again, false);
});

const claude = { who: "Claude", marksEnd: true, key: "sk-secret" };

test("an error in a stream stands for a refusal only before the reply has begun", () => {
  const overloaded = {
    type: "error",
    error: { type: "overloaded_error", message: "Overloaded for sk-secret" },
  };
  const early = errorInReply(claude, overloaded, false);
  assert.equal(early.kind, "busy");
  assert.equal(early.message, "Claude refused the request (529): Overloaded for [key].");
  const late = errorInReply(claude, overloaded, true);
  assert.equal(late.kind, "broken");
  assert.equal(
    late.message,
    "Claude stopped partway: Overloaded for [key]. It may still charge for that step.",
  );
  // OpenRouter gives the status as a number, and may have waited a while before it.
  const upstream = { error: { code: 502, message: "Provider disconnected" } };
  assert.equal(errorInReply(claude, upstream, false).kind, "fault");
  // Without a status there is no telling what happened.
  assert.equal(errorInReply(claude, { error: "oops" }, false).kind, "broken");
});

test("a model on this computer is never said to charge", () => {
  const mine = { who: "your model", marksEnd: false, free: true };
  assert.equal(
    replyLost(mine).message,
    "The connection to your model was lost before its reply was finished.",
  );
});
