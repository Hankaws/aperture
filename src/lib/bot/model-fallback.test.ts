import assert from "node:assert/strict";
import { test } from "node:test";
import { ProviderFailure, ProviderRefusal } from "../agent/provider-failure.ts";
import type { ProviderId } from "../billing/plans.ts";
import {
  anotherMayHelp,
  fallbackNote,
  hostIsDown,
  modelLabel,
  nextProvider,
  noteFirst,
} from "./model-fallback.ts";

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

test("another model is offered when the chosen one is down, out of reach or out of credit", () => {
  assert.equal(anotherMayHelp(refusal(503)), true);
  assert.equal(anotherMayHelp(refusal(402, "Your account has no credit left")), true);
  assert.equal(anotherMayHelp(new ProviderFailure("unreachable", "Could not reach it.")), true);
  // A wrong key is said, not hidden behind another model, and neither is a request it turned down.
  assert.equal(anotherMayHelp(refusal(401, "Incorrect API key provided")), false);
  assert.equal(anotherMayHelp(refusal(400, "This request breaks our rules")), false);
  assert.equal(anotherMayHelp(new ProviderFailure("declined", "It would not answer.")), false);
  assert.equal(anotherMayHelp(new Error("Stopped.")), false);
});

test("only a saved key is offered, never the chosen model, and DeepSeek not for pictures", () => {
  const have = new Set<ProviderId>(["grok", "deepseek", "openai"]);
  assert.equal(nextProvider("grok", have, false), "openai");
  assert.equal(nextProvider("custom", have, true), "grok");
  assert.equal(nextProvider("openai", new Set(["deepseek"]), true), null);
  assert.equal(nextProvider("openai", new Set(["deepseek"]), false), "deepseek");
  assert.equal(nextProvider("grok", new Set(["grok"]), false), null);
  // The chosen one can no longer be asked: any saved key but the one that failed.
  assert.equal(nextProvider(null, new Set(["grok", "openai"]), false, "grok"), "openai");
});

test("when an offered model fails too, each other key gets its turn", () => {
  const have = new Set<ProviderId>(["grok", "anthropic", "openai", "gemini"]);
  const offered = [nextProvider("grok", have, false)!];
  while (offered.length < 4) offered.push(nextProvider("grok", have, false, offered.at(-1)!)!);
  assert.deepEqual(offered, ["anthropic", "openai", "gemini", "anthropic"]);
  // With one other key there is nothing left to offer once it has failed.
  assert.equal(nextProvider("grok", new Set(["grok", "openai"]), false, "openai"), null);
});

test("an answer from another model says so, in front of its first words", () => {
  assert.equal(modelLabel({ provider: "anthropic" }), "Claude");
  assert.equal(modelLabel({ provider: "custom", model: "nemotron" }), "nemotron");
  const note = fallbackNote("Grok", "Claude");
  assert.equal(note, "Grok could not answer, so this is from Claude.");
  assert.equal(fallbackNote(null, "Claude"), "This is from Claude.");

  const said: string[] = [];
  const onText = noteFirst(note, (text) => said.push(text));
  // Stopped before it wrote anything, there is no answer, so no note either.
  onText("");
  assert.deepEqual(said, []);
  onText("Hel");
  onText("lo");
  assert.deepEqual(said, [`${note}\n\nHel`, "lo"]);

  const plain: string[] = [];
  noteFirst(null, (text) => plain.push(text))("Hello");
  assert.deepEqual(plain, ["Hello"]);
});

test("stopped bot streams drop late text and the fallback notice", () => {
  const ctrl = new AbortController();
  const seen: string[] = [];
  const send = noteFirst("Fallback", (text) => seen.push(text), ctrl.signal);
  ctrl.abort();
  send("late");
  assert.deepEqual(seen, []);
});
