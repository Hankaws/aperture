import assert from "node:assert/strict";
import test from "node:test";
import {
  modelCaption,
  modelOptions,
  NO_MODEL_KEY,
  RECORDED_DEMO,
  type CaptionAccount,
} from "./model-caption.ts";
import type { ModelSource, ProviderId } from "./plans.ts";

const NO_ENDPOINT = { base: null, model: null, keySet: false, last4: null };
const here = { local: null, recorded: false };

function account(
  modelSource: ModelSource,
  keys: Partial<Record<ProviderId, string | null>> = {},
  custom: CaptionAccount["custom"] = NO_ENDPOINT,
): CaptionAccount {
  const of = (id: ProviderId) => ({ set: id in keys, last4: keys[id] ?? null });
  return {
    modelSource,
    custom,
    keys: {
      grok: of("grok"),
      openai: of("openai"),
      anthropic: of("anthropic"),
      gemini: of("gemini"),
      deepseek: of("deepseek"),
    },
  };
}

test("an account without a key is never said to have one", () => {
  assert.equal(modelCaption(null, null), NO_MODEL_KEY);
  assert.equal(modelCaption(account("hosted"), null), NO_MODEL_KEY);
  assert.equal(modelCaption(account("openai", { grok: "1111" }), null), "No GPT key");
  const labels = modelOptions(account("hosted"), "hosted", here).map((option) => option.label);
  assert.equal(labels[0], NO_MODEL_KEY);
  assert.ok(!labels.some((label) => label.startsWith("Your ")));
});

test("an account that never picked the model it has a key for is told so", () => {
  const saved = account("hosted", { openai: "4444" });
  assert.equal(modelCaption(saved, null), "No model picked");
  assert.equal(modelOptions(saved, "hosted", here)[0]?.label, "No model picked");
  const endpoint = { base: "http://a.test/v1", model: "free", keySet: false, last4: null };
  assert.equal(modelCaption(account("hosted", {}, endpoint), null), "No model picked");
});

test("the model in use is named with its key's last four, when they can be read", () => {
  assert.equal(modelCaption(account("hosted", { grok: "1111" }), null), "Your Grok ···1111");
  assert.equal(modelCaption(account("grok", { grok: null }), null), "Your Grok key");
  assert.equal(modelCaption(account("gemini", { gemini: "2222" }), null), "Your Gemini ···2222");
  const endpoint = { base: "http://a.test/v1", model: "free", keySet: true, last4: "3333" };
  assert.equal(modelCaption(account("custom", {}, endpoint), null), "Custom · free ···3333");
  assert.equal(modelCaption(account("custom"), null), "Custom · endpoint");
  assert.equal(modelCaption(account("local"), "qwen"), "This computer · qwen");
  assert.equal(modelCaption(account("local"), null), "This computer (set up)");
});

test("on the demo, a new account's choice is the recorded demo", () => {
  const [first] = modelOptions(account("hosted"), "hosted", { local: null, recorded: true });
  assert.deepEqual(first, { value: "hosted", label: RECORDED_DEMO, disabled: false });
});

test("the picker offers Grok once, and the model picked now is always in it", () => {
  const all: ProviderId[] = ["grok", "openai", "anthropic", "gemini", "deepseek"];
  for (const saved of [[], ["grok"], ["openai"], all] as ProviderId[][]) {
    const keys = Object.fromEntries(saved.map((id) => [id, "0000"]));
    for (const source of ["hosted", ...all, "custom", "local"] as ModelSource[]) {
      const options = modelOptions(account(source, keys), source, here);
      const at = `${source} with ${saved.join(", ") || "no key"}`;
      assert.equal(options.filter((option) => option.value === source).length, 1, at);
      assert.equal(options.filter((option) => /Grok/.test(option.label)).length, 1, at);
      assert.equal(new Set(options.map((option) => option.value)).size, options.length, at);
    }
  }
});

test("a model without its key cannot be picked, and says what it needs", () => {
  const options = modelOptions(account("anthropic", { anthropic: "0000" }), "anthropic", here);
  const open = options.filter((option) => !option.disabled).map((option) => option.label);
  assert.deepEqual(open, ["Your Claude"]);
  assert.ok(options.some((option) => option.label === "GPT (add key)"));
  // An outside agent is picked: none of these is, and Grok is still there once.
  assert.equal(modelOptions(account("hosted"), null, here)[0]?.label, "Grok (add key)");
});
