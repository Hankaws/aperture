import assert from "node:assert/strict";
import { test } from "node:test";
import { providerSaid } from "./provider-error.ts";

test("a bare provider message is kept", () => {
  assert.equal(
    providerSaid({ error: { message: "llama3.1 is not a valid model ID", code: 400 } }),
    "llama3.1 is not a valid model ID",
  );
});

test("OpenRouter's wrapper gives way to the provider's own words", () => {
  const said = providerSaid({
    error: {
      message: "Provider returned error",
      code: 400,
      metadata: {
        provider_name: "Crusoe",
        raw: JSON.stringify({
          error: {
            message: "Input length (178937) exceeds model's maximum context length (131072).",
          },
        }),
      },
    },
  });
  assert.equal(
    said,
    "Crusoe: Input length (178937) exceeds model's maximum context length (131072).",
  );
});

test("a moderation flag names the reasons", () => {
  assert.equal(
    providerSaid({
      error: {
        message: "Provider returned error",
        metadata: { reasons: ["violence"], provider_name: "Mistral" },
      },
    }),
    "Mistral: violence",
  );
});

test("a degraded NVIDIA function says the provider is down, not the raw JSON", () => {
  const said = providerSaid({
    error: {
      message: "Provider returned error",
      code: 400,
      metadata: {
        provider_name: "Nvidia",
        raw: JSON.stringify({
          status: 400,
          title: "Bad Request",
          detail:
            "Function id '948fe171-ce7a-4332-8bc0-5e14e90259f9': DEGRADED function cannot be invoked",
        }),
      },
    },
  });
  assert.equal(
    said,
    "Nvidia: DEGRADED function cannot be invoked. That provider is down for this model. Pick another.",
  );
});
