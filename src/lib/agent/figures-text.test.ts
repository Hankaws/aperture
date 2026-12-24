import assert from "node:assert/strict";
import { test } from "node:test";
import { figuresLine, figuresNotes, figuresRows, ownerOf } from "./figures-text.ts";
import { agentFigures, type ModelFigures } from "./figures.ts";

const row = (parts: Partial<ModelFigures> = {}): ModelFigures => ({
  provider: "grok",
  model: "grok-4.5",
  calls: 4,
  retries: 0,
  input: 11_300,
  cached: 0,
  output: 1_100,
  unreported: 0,
  usd: 0.0292,
  ...parts,
});
const line = (...models: ModelFigures[]) => figuresLine({ models });

test("one line says which model, how many tokens, what they cost, and how long it took", () => {
  assert.equal(
    figuresLine({ models: [row({ retries: 1 })], ms: 42_300 }),
    "grok-4.5 · 12.4K tokens · about $0.03 · 1 retry · 42s",
  );
  assert.equal(
    line(row({ input: 1_900_000, output: 0, usd: 3.8, retries: 2 })),
    "grok-4.5 · 1.9M tokens · about $3.80 · 2 retries",
  );
  assert.equal(
    line(row({ input: 900, output: 34, usd: 0.002 })),
    "grok-4.5 · 934 tokens · under $0.01",
  );
});

test("two models are named and added up, more are counted", () => {
  const second = row({ provider: "openai", model: "gpt-6-sol", input: 600, output: 0, usd: 0.03 });
  const third = row({
    provider: "openai",
    model: "gpt-6-luna",
    input: 1_000,
    output: 0,
    usd: 0.01,
  });
  assert.equal(line(row(), second), "grok-4.5 + gpt-6-sol · 13K tokens · about $0.06");
  assert.equal(line(row(), second, third), "3 models · 14K tokens · about $0.07");
});

test("numbers that are missing are said to be missing", () => {
  const silent = row({ input: 0, output: 0, usd: 0, unreported: 1 });
  assert.equal(line(silent), "grok-4.5 · tokens and cost not reported");
  // What is known is the least it can be, so it is not rounded up.
  assert.equal(line(row({ unreported: 1 })), "grok-4.5 · at least 12.4K tokens · at least $0.02");
  assert.equal(
    line(row({ unreported: 1, input: 900, output: 34, usd: 0.002 })),
    "grok-4.5 · at least 934 tokens · cost not fully reported",
  );
  const unlisted = row({ provider: "custom", model: "qwen", usd: null });
  assert.equal(line(unlisted), "qwen · 12.4K tokens · cost not known");
  assert.equal(line(row(), unlisted), "grok-4.5 + qwen · 24.8K tokens · at least $0.02");
});

test("a model on the person's own computer is free, and so is what never left", () => {
  assert.equal(
    line(row({ provider: "local", model: "qwen3", usd: 0 })),
    "qwen3 · 12.4K tokens · free",
  );
  assert.equal(
    line(row({ provider: "local", model: "qwen3", usd: 0, input: 0, output: 0, unreported: 2 })),
    "qwen3 · tokens not reported · free",
  );
  assert.equal(
    line(row({ input: 0, output: 0, usd: 0, retries: 2 })),
    "grok-4.5 · no tokens used · 2 retries",
  );
});

test("an outside agent may say what it cost, never what it used", () => {
  assert.equal(line(agentFigures("Helper", null)), "Helper · tokens and cost not reported");
  assert.equal(line(agentFigures("Helper", 0.25)), "Helper · tokens not reported · about $0.25");
  assert.deepEqual(figuresRows(agentFigures("Helper", 0.25)), [
    ["Tokens", "not reported"],
    ["Cost", "about $0.25"],
  ]);
  assert.deepEqual(figuresNotes({ models: [agentFigures("Helper", null)] }), [
    "The agent runs on its own server. It can say what a run cost, not how many tokens it used.",
  ]);
});

test("each model has its own figures, with whose it is", () => {
  assert.deepEqual(figuresRows(row({ cached: 9_000, retries: 1 })), [
    ["Read", "11,300 tokens, 9,000 of them from its cache"],
    ["Written", "1,100 tokens"],
    ["Calls", "4, 1 of them a retry"],
    ["Cost", "about $0.03"],
  ]);
  assert.deepEqual(figuresRows(row({ input: 0, output: 0, usd: 0, unreported: 4 })), [
    ["Tokens", "not reported"],
    ["Calls", "4"],
    ["Cost", "not reported"],
  ]);
  assert.deepEqual(
    (["anthropic", "custom", "local", "agent"] as const).map((provider) =>
      ownerOf(row({ provider })),
    ),
    ["Anthropic Claude", "your own endpoint", "on your computer", "outside agent"],
  );
});

test("the notes say why the real figures may be higher, and what the price is", () => {
  const [gap, price, cap] = figuresNotes({ models: [row({ unreported: 1 })] });
  assert.match(gap!, /^1 call broke off or did not say what it used/);
  assert.match(price!, /list prices/);
  assert.match(cap!, /fixed amount for each run/);
  assert.match(figuresNotes({ models: [row({ unreported: 3 })] })[0]!, /^3 calls broke off/);
  assert.equal(figuresNotes({ models: [row()] }).length, 2);
  assert.deepEqual(figuresNotes({ models: [row({ provider: "local", usd: 0 })] }), []);
});
