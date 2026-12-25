import assert from "node:assert/strict";
import test from "node:test";
import type { ModelSource, ProviderId } from "../billing/plans.ts";
import {
  answersFromReplay,
  hasOwnModel,
  isSignedInUserId,
  sourceAfterKey,
  usesKeyOf,
  type OwnModels,
} from "./own-model.ts";

function account(
  modelSource: ModelSource,
  keys: ProviderId[] = [],
  custom: OwnModels["custom"] = { base: null, model: null },
): OwnModels {
  const set = (id: ProviderId) => ({ set: keys.includes(id) });
  return {
    modelSource,
    custom,
    keys: {
      grok: set("grok"),
      openai: set("openai"),
      anthropic: set("anthropic"),
      gemini: set("gemini"),
      deepseek: set("deepseek"),
    },
  };
}
const endpoint = { base: "https://models.example.test/v1", model: "free" };

test("on the demo, a visitor and an account without a key get the recordings", () => {
  assert.equal(answersFromReplay("demo", null), true);
  assert.equal(answersFromReplay("demo", null, "openai"), true);
  assert.equal(answersFromReplay("demo", account("hosted")), true);
  assert.equal(answersFromReplay("demo", account("custom")), true);
});

test("on the demo, a saved key or endpoint answers for the model it belongs to", () => {
  assert.equal(answersFromReplay("demo", account("hosted", ["grok"])), false);
  assert.equal(answersFromReplay("demo", account("gemini", ["gemini"])), false);
  assert.equal(answersFromReplay("demo", account("custom", [], endpoint)), false);
  assert.equal(answersFromReplay("demo", account("local")), false);
});

test("a key for one model does not answer for another", () => {
  const openai = account("hosted", ["openai"]);
  assert.equal(answersFromReplay("demo", openai), true);
  assert.equal(answersFromReplay("demo", openai, "openai"), false);
  assert.equal(answersFromReplay("demo", openai, "anthropic"), true);
  assert.equal(hasOwnModel(account("custom", [], { ...endpoint, model: null }), "custom"), false);
});

test("the first key an account saves is the one Composer uses", () => {
  // A new account's choice is Grok, and it has no key for it.
  assert.equal(sourceAfterKey(account("hosted", ["openai"]), "openai"), "openai");
  assert.equal(sourceAfterKey(account("hosted", ["grok"]), "grok"), "hosted");
  // The key of the model in use was removed, or its endpoint was never filled in.
  assert.equal(sourceAfterKey(account("gemini", ["anthropic"]), "anthropic"), "anthropic");
  assert.equal(sourceAfterKey(account("custom", ["deepseek"]), "deepseek"), "deepseek");
});

test("another key does not take the place of a model that answers", () => {
  assert.equal(sourceAfterKey(account("hosted", ["grok", "openai"]), "openai"), "hosted");
  assert.equal(sourceAfterKey(account("anthropic", ["anthropic", "grok"]), "grok"), "anthropic");
  assert.equal(sourceAfterKey(account("custom", ["openai"], endpoint), "openai"), "custom");
  assert.equal(sourceAfterKey(account("local", ["openai"]), "openai"), "local");
});

test("the default model runs on the account's Grok key", () => {
  assert.equal(usesKeyOf("hosted", "grok"), true);
  assert.equal(usesKeyOf("grok", "grok"), true);
  assert.equal(usesKeyOf("hosted", "openai"), false);
  assert.equal(usesKeyOf("custom", "grok"), false);
});

test("a replay deployment stays recorded for everyone, and any other host never is", () => {
  const everything = account("openai", ["grok", "openai"], endpoint);
  assert.equal(answersFromReplay("replay", everything), true);
  assert.equal(answersFromReplay("model", null), false);
  assert.equal(answersFromReplay("model", account("hosted")), false);
});

test("a visitor's cookie and the pool they share are not a signed-in person", () => {
  assert.equal(isSignedInUserId("visitor:5b0f6c0e-6f0b-4c56-9a3c-0d6b6b1f2a11"), false);
  assert.equal(isSignedInUserId("dev-user"), false);
  assert.equal(isSignedInUserId("Vb3k9"), true);
});
