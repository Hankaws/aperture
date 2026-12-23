import assert from "node:assert/strict";
import test from "node:test";
import { anthropicUsage, openAiUsage } from "./usage.ts";

test("OpenAI-compatible usage is read from prompt and completion tokens", () => {
  assert.deepEqual(openAiUsage({ usage: { prompt_tokens: 1200, completion_tokens: 80 } }), {
    input: 1200,
    output: 80,
  });
});

test("a server that does not say what it read has not reported", () => {
  for (const usage of [
    undefined,
    null,
    "none",
    {},
    { prompt_tokens: "lots", completion_tokens: -3 },
    { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    { prompt_tokens: Number.NaN, completion_tokens: 12 },
    { prompt_tokens: 1e300, completion_tokens: 12 },
  ]) {
    assert.equal(openAiUsage({ usage }), undefined, JSON.stringify(usage));
    assert.equal(anthropicUsage({ usage }), undefined, JSON.stringify(usage));
  }
});

test("thinking that a provider leaves out of the completion counts as output", () => {
  // xAI's own example: 32 read, 9 written, 94 thought with.
  const usage = { prompt_tokens: 32, completion_tokens: 9, total_tokens: 135 };
  assert.deepEqual(openAiUsage({ usage }), { input: 32, output: 103 });
  // OpenAI and DeepSeek count it in, so the total says nothing new.
  const whole = { prompt_tokens: 32, completion_tokens: 103, total_tokens: 135 };
  assert.deepEqual(openAiUsage({ usage: whole }), { input: 32, output: 103 });
});

test("cached tokens are told apart, because they cost less", () => {
  const usage = {
    prompt_tokens: 5000,
    completion_tokens: 40,
    total_tokens: 5040,
    prompt_tokens_details: { cached_tokens: 4096, cache_write_tokens: 512 },
  };
  assert.deepEqual(openAiUsage({ usage }), { input: 5000, output: 40, cached: 4096, written: 512 });
});

test("a price is taken from xAI and OpenRouter, and from nobody else", () => {
  const usage = { prompt_tokens: 100, completion_tokens: 10 };
  const ticks = { ...usage, cost_in_usd_ticks: 37_756_000 };
  assert.equal(openAiUsage({ usage: ticks })?.usd, 0.0037756);

  const cost = { ...usage, cost: 0.25 };
  assert.equal(openAiUsage({ usage: cost }, true)?.usd, 0.25);
  assert.equal(openAiUsage({ usage: cost })?.usd, undefined);
  assert.equal(openAiUsage({ usage: { ...usage, cost: 0 } }, true)?.usd, 0);
  // With the person's own key for the provider behind it, that provider's bill comes on top.
  const own = { ...cost, is_byok: true, cost_details: { upstream_inference_cost: 0.5 } };
  assert.equal(openAiUsage({ usage: own }, true)?.usd, 0.75);
  assert.equal(openAiUsage({ usage: { ...own, cost: 0 } }, true)?.usd, 0.5);
  assert.equal(openAiUsage({ usage: { ...own, is_byok: false } }, true)?.usd, 0.25);
});

test("Anthropic usage counts cache reads and writes as input", () => {
  assert.deepEqual(
    anthropicUsage({
      model: "claude-opus-5-5",
      usage: {
        input_tokens: 40,
        cache_read_input_tokens: 9000,
        cache_creation_input_tokens: 500,
        output_tokens: 120,
        iterations: null,
      },
    }),
    { input: 9540, output: 120, cached: 9000, written: 500, model: "claude-opus-5-5" },
  );
});

test("a request that Claude declined partway counts for both models that wrote", () => {
  const each = (output_tokens: number, input_tokens = 1000) => ({
    input_tokens,
    output_tokens,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
  });
  const model = "claude-opus-4-8";
  // The usage at the top is only that of the last try.
  const usage = { ...each(300), iterations: [each(50), each(300)] };
  assert.deepEqual(anthropicUsage({ model, usage }), { input: 2000, output: 350, model });
  const early = { ...each(300), iterations: [each(0), each(300)] };
  assert.deepEqual(anthropicUsage({ model, usage: early }), { input: 1000, output: 300, model });
  const all = { ...each(0), iterations: [each(0), each(0)] };
  assert.deepEqual(anthropicUsage({ model, usage: all }), { input: 1000, output: 0, model });
});
