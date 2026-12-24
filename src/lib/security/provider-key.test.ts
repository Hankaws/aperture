import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProviderId } from "../billing/plans.ts";
import { validateProviderKey } from "./secrets.server.ts";

const REST = "Ab8Zx9Yw8Vu7Ts6-Rq5Po4Nm3Lk2_Ji1Hg0Fe9";

test("a provider's key is known by how it starts, today's kind and the one before", () => {
  const good: Array<[ProviderId, string]> = [
    ["grok", "xai-"],
    ["openai", "sk-proj-"],
    ["anthropic", "sk-ant-"],
    ["gemini", "AQ."],
    ["gemini", "AIza"],
    ["deepseek", "sk-"],
  ];
  for (const [provider, start] of good)
    assert.equal(validateProviderKey(provider, ` ${start}${REST}\n`), `${start}${REST}`);
});

test("another provider's key is refused, and the message never repeats it", () => {
  const wrong: Array<[ProviderId, string, RegExp]> = [
    ["gemini", "sk-", /^Error: Gemini keys start with AQ\. or AIza$/],
    ["openai", "AQ.", /^Error: OpenAI keys start with sk-$/],
    ["anthropic", "sk-proj-", /^Error: Anthropic keys start with sk-ant-$/],
  ];
  for (const [provider, start, message] of wrong)
    assert.throws(() => validateProviderKey(provider, `${start}${REST}`), message);
});
