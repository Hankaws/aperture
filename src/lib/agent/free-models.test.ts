import assert from "node:assert/strict";
import { test } from "node:test";
import { isFreePricing, modelListKind, modelsFrom } from "./free-models.ts";

test("a model is free only when prompt, completion and any request price are zero", () => {
  assert.equal(isFreePricing({ prompt: "0", completion: "0" }), true);
  assert.equal(isFreePricing({ prompt: "0", completion: "0", request: "0" }), true);
  assert.equal(isFreePricing({ prompt: "0", completion: "0", request: "0.1" }), false);
  assert.equal(isFreePricing({ prompt: "0.000001", completion: "0" }), false);
  assert.equal(isFreePricing(null), false);
});

test("OpenRouter keeps the free models, including an id that starts with ~", () => {
  const models = modelsFrom(
    {
      data: [
        {
          id: "openai/gpt-4o-mini",
          name: "GPT-4o mini",
          pricing: { prompt: "0.15", completion: "0.6" },
        },
        {
          id: "google/gemma-4-31b-it:free",
          name: "Google: Gemma 4 31B (free)",
          pricing: { prompt: "0", completion: "0" },
        },
        {
          id: "~z-ai/glm-latest:free",
          name: "Z.ai: GLM Latest (free)",
          pricing: { prompt: "0", completion: "0" },
        },
        {
          id: "google/lyria-4",
          name: "Lyria",
          pricing: { prompt: "0", completion: "0", request: "0.1" },
        },
        { id: "not a model", pricing: { prompt: "0", completion: "0" } },
      ],
    },
    "free",
  );
  assert.deepEqual(
    models.map((m) => m.id),
    ["google/gemma-4-31b-it:free", "~z-ai/glm-latest:free"],
  );
});

test("a local server lists every model it has, and the host decides which list", () => {
  assert.deepEqual(
    modelsFrom({ data: [{ id: "llama3.1" }, { id: "qwen2.5-coder:7b" }] }, "local").map(
      (m) => m.id,
    ),
    ["llama3.1", "qwen2.5-coder:7b"],
  );
  assert.equal(modelListKind("https://openrouter.ai/api/v1"), "free");
  assert.equal(modelListKind("http://127.0.0.1:11434/v1"), "local");
  assert.equal(modelListKind("http://example.com/v1"), null);
});
