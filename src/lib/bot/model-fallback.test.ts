import assert from "node:assert/strict";
import { test } from "node:test";
import { ProviderRefusal } from "../agent/provider-failure.ts";
import { fallbackNote, hostIsDown, modelLabel, nextProvider } from "./model-fallback.ts";

function refusal(status: number, message = "busy") {
  return new ProviderRefusal(message, new Response(null, { status }));
}

test("a host that is down is not a wrong key", () => {
  for (const status of [404, 408, 429, 500, 502, 503, 504, 529]) {
    assert.equal(hostIsDown(refusal(status)), true, String(status));
  }
  assert.equal(hostIsDown(refusal(400, "Function is DEGRADED and cannot be invoked")), true);
  for (const status of [400, 401, 402, 403]) {
    assert.equal(hostIsDown(refusal(status, "refused")), false, String(status));
  }
  assert.equal(hostIsDown(new Error("Endpoint refused the request (503): overloaded")), true);
  assert.equal(hostIsDown(new Error("Endpoint refused the request (401): no key")), false);
  assert.equal(hostIsDown(new Error("Stopped.")), false);
});

test("the next model is one they already saved, and DeepSeek is skipped for pictures", () => {
  const have = new Set(["grok", "deepseek", "openai"] as const);
  assert.equal(nextProvider("grok", have, false), "openai");
  assert.equal(nextProvider("custom", have, true), "grok");
  assert.equal(nextProvider("openai", new Set(["deepseek"]), true), null);
  assert.equal(nextProvider("openai", new Set(["deepseek"]), false), "deepseek");
  assert.equal(fallbackNote("Grok", "Claude"), "Grok was busy, so this is from Claude.");
  assert.equal(modelLabel({ provider: "anthropic" }), "Claude");
  assert.equal(modelLabel({ provider: "custom", model: "nemotron" }), "nemotron");
});
