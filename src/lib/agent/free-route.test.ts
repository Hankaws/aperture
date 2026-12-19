import assert from "node:assert/strict";
import { test } from "node:test";
import { downProvider, freeRetry, freeRoute, FREE_ROUTER } from "./free-route.ts";

const nvidia =
  "Endpoint refused the request (400): Nvidia: DEGRADED function cannot be invoked. That provider is down for this model. Pick another.";

test("a free OpenRouter model asks the free router to take over", () => {
  assert.deepEqual(freeRoute("https://openrouter.ai/api/v1", "nvidia/nemotron-3-nano:free"), {
    models: ["nvidia/nemotron-3-nano:free", FREE_ROUTER],
  });
  assert.equal(freeRoute("https://openrouter.ai/api/v1", FREE_ROUTER), null);
  assert.equal(freeRoute("https://openrouter.ai/api/v1", "openai/gpt-4o-mini"), null);
  assert.equal(freeRoute("http://127.0.0.1:11434/v1", "llama3.1"), null);
});

test("a degraded free model is asked again through the free router, skipping that provider", () => {
  assert.equal(freeRetry(400, nvidia, "nvidia/nemotron-3-nano:free", "https://openrouter.ai/api/v1"), FREE_ROUTER);
  assert.equal(downProvider(nvidia), "nvidia");
  assert.equal(freeRetry(401, nvidia, "nvidia/nemotron-3-nano:free", "https://openrouter.ai/api/v1"), null);
  assert.equal(freeRetry(400, "llama3.1 is not a valid model ID", "llama3.1", "https://openrouter.ai/api/v1"), null);
  assert.equal(freeRetry(400, nvidia, FREE_ROUTER, "https://openrouter.ai/api/v1"), null);
});
