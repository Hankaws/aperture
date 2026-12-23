import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatMessage, Completion, CompletionCfg } from "./complete.server.ts";
import { addUp, figuresFrom, measuredHost, newMeter, type ModelFigures } from "./figures.ts";
import type { LoopHost } from "./loop.ts";
import { ProviderFailure, type FailureKind } from "./provider-failure.ts";
import type { TokenUsage } from "./usage.ts";

type Reply = {
  usage?: TokenUsage;
  /** What it told before it ended. */
  early?: TokenUsage;
  fails?: FailureKind;
};

const GROK = { provider: "grok", model: "grok-4.5" } as const;
const talk = (length: number): ChatMessage[] =>
  Array.from({ length }, () => ({ role: "user", content: "?" }));

/** A model that answers from a list, with its calls counted. */
function counted(
  replies: Reply[],
  { asked = GROK as Pick<ModelFigures, "provider" | "model">, meter = newMeter() } = {},
) {
  const answer = async (cfg: CompletionCfg): Promise<Completion> => {
    const { early, fails, usage } = replies.shift()!;
    if (early) cfg.onUsage?.(early);
    if (fails) throw new ProviderFailure(fails, `It was ${fails}.`);
    return { content: "ok", usage };
  };
  const model: LoopHost = { complete: answer, completeStreaming: answer };
  const host = measuredHost(model, meter, () => asked);
  /** One step of a run whose conversation has so many messages. */
  const step = (length: number, stream = true, provider: CompletionCfg["provider"] = "grok") => {
    const cfg = { provider, apiKey: "k" };
    const sent = stream
      ? host.completeStreaming(cfg, talk(length), true, () => {})
      : host.complete(cfg, talk(length), true);
    return sent.catch(() => undefined);
  };
  return { step, meter };
}

/** A row with a cost that can be compared: sums of fractions are not exact. */
const rows = (models: ModelFigures[]) =>
  models.map(({ usd, ...row }) => ({ ...row, usd: usd === null ? null : Number(usd.toFixed(8)) }));
const row = (parts: Partial<ModelFigures>): ModelFigures => ({
  ...GROK,
  calls: 1,
  retries: 0,
  input: 0,
  cached: 0,
  output: 0,
  unreported: 0,
  usd: 0,
  ...parts,
});

test("the calls of a run are added up, with their price", async () => {
  const { step, meter } = counted([
    { usage: { input: 1000, output: 100 } },
    { usage: { input: 2000, output: 50, cached: 500 } },
  ]);
  await step(2);
  await step(4, false);
  assert.deepEqual(rows(meter.models()), [
    row({ calls: 2, input: 3000, cached: 500, output: 150, usd: 0.00605 }),
  ]);
});

test("a request that is sent again after a busy provider is a retry, the next step is not", async () => {
  const used = { usage: { input: 1000, output: 0 } };
  const { step, meter } = counted([{ fails: "busy" }, { fails: "fault" }, used, used]);
  for (const length of [2, 2, 2, 4]) await step(length);
  assert.deepEqual(rows(meter.models()), [row({ calls: 4, retries: 2, input: 2000, usd: 0.004 })]);
  // Nobody asks again by itself after these.
  const over = counted([{ fails: "broken" }, used]);
  await over.step(2);
  await over.step(2);
  assert.equal(over.meter.models()[0]!.retries, 0);
});

test("what a provider did not tell is said to be missing, never taken for nothing", async () => {
  const early = { input: 1000, output: 100 };
  const told = { input: 1000, output: 100, usd: 0.0026 };
  const cases: Array<[Reply, Partial<ModelFigures>]> = [
    [{}, { unreported: 1 }],
    [
      { early, fails: "broken" },
      { ...told, unreported: 1 },
    ],
    [{ fails: "broken" }, { unreported: 1 }],
    [{ fails: "timeout" }, { unreported: 1 }],
    [{ fails: "other" }, { unreported: 1 }],
    // The model would not answer, and said what that took.
    [{ early, fails: "declined" }, told],
    [{ fails: "declined" }, { unreported: 1 }],
    // Nothing was answered, so there is nothing to tell.
    [{ fails: "busy" }, {}],
    [{ fails: "unreachable" }, {}],
    [{ fails: "credit" }, {}],
    [{ fails: "key" }, {}],
  ];
  for (const [reply, expected] of cases) {
    const { step, meter } = counted([reply]);
    await step(2);
    assert.deepEqual(rows(meter.models()), [row(expected)], JSON.stringify(reply));
  }
});

test("a price is the provider's own, else the listed one, else unknown", async () => {
  const usage = { input: 1000, output: 100 };
  const cost = async (asked: Pick<ModelFigures, "provider" | "model">, own: TokenUsage) => {
    const { step, meter } = counted([{ usage: own }, { usage: own }], { asked });
    await step(2);
    await step(4);
    return rows(meter.models())[0]!.usd;
  };
  assert.equal(await cost(GROK, { ...usage, usd: 0.5 }), 1);
  assert.equal(await cost(GROK, usage), 0.0052);
  assert.equal(await cost({ provider: "custom", model: "mine" }, usage), null);
  assert.equal(await cost({ provider: "custom", model: "mine" }, { ...usage, usd: 0 }), 0);
  assert.equal(await cost({ provider: "local", model: "llama3.1" }, usage), 0);
});

test("a reply by another model than the one that was asked counts for that one", async () => {
  const asked = { provider: "anthropic", model: "claude-opus-5-5" } as const;
  const by = (model: string): Reply => ({ usage: { input: 1000, output: 0, model } });
  const { step, meter } = counted(
    [by("claude-opus-5-5"), by("claude-opus-5-5-20261001"), by("claude-opus-4-8")],
    { asked },
  );
  for (const length of [2, 4, 6]) await step(length);
  assert.deepEqual(rows(meter.models()), [
    row({ ...asked, calls: 2, input: 2000, usd: 0.008 }),
    row({ ...asked, model: "claude-opus-4-8", input: 1000, usd: 0.005 }),
  ]);
});

test("a replay asks no model, so it has no figures", async () => {
  const { step, meter } = counted([{ usage: { input: 1000, output: 0 } }]);
  await step(2, true, "replay");
  assert.deepEqual(meter.models(), []);
});

test("a crew and a second model share one meter, on top of what an earlier server counted", async () => {
  const usage = { input: 1000, output: 0 };
  const meter = newMeter(undefined, [row({ calls: 3, input: 5000, usd: 0.01 })]);
  const second = { provider: "openai", model: "gpt-6-sol" } as const;
  await Promise.all([
    counted([{ usage }], { meter }).step(2),
    counted([{ usage }], { meter }).step(2),
    counted([{ usage }], { meter, asked: second }).step(2),
  ]);
  assert.deepEqual(rows(meter.models()), [
    row({ calls: 5, input: 7000, usd: 0.014 }),
    row({ ...second, input: 1000, usd: 0.002 }),
  ]);
});

test("a run tells its figures as they come, in order, and goes on if nobody can take them", async () => {
  const heard: Array<Pick<ModelFigures, "calls" | "output" | "unreported">> = [];
  let writing = 0;
  const meter = newMeter(async (models) => {
    assert.equal(++writing, 1, "one save at a time");
    await new Promise((resolve) => setTimeout(resolve, 2));
    const { calls, output, unreported } = models[0]!;
    heard.push({ calls, output, unreported });
    writing -= 1;
  });
  const { step } = counted(
    [{ early: { input: 10, output: 1 }, usage: { input: 10, output: 9 } }, { fails: "broken" }],
    { meter },
  );
  await step(2);
  await step(4);
  assert.deepEqual(heard.at(0), { calls: 1, output: 0, unreported: 1 }, "before the first request");
  assert.deepEqual(heard.at(-1), { calls: 2, output: 9, unreported: 1 });
  assert.equal(heard.length, 5, "each call's start and end, and its first numbers");

  const down = newMeter(() => Promise.reject(new Error("database down")));
  await counted([{ usage: { input: 10, output: 0 } }], { meter: down }).step(2);
  assert.equal(down.models()[0]!.input, 10);
});

test("rows of one model become one, with no cost if one of them has none", () => {
  const more = { calls: 2, input: 100, output: 5 };
  assert.deepEqual(addUp([row({ ...more, usd: 0.5 }), row({ ...more, usd: 0.25 })]), [
    row({ calls: 4, input: 200, output: 10, usd: 0.75 }),
  ]);
  assert.equal(addUp([row({ usd: null }), row({ usd: 1 })])[0]!.usd, null);
  const apart = [row({}), row({ model: "grok-4.3" }), row({ provider: "custom" })];
  assert.deepEqual(addUp(apart), apart);
  assert.deepEqual(addUp([]), []);
});

test("saved figures are taken in only as far as they can be true", () => {
  const good = row({ calls: 2, input: 100, cached: 50, output: 5, usd: 0.5 });
  assert.deepEqual(figuresFrom({ models: [good], ms: 1200 }), { models: [good], ms: 1200 });
  assert.deepEqual(figuresFrom({ models: [{ ...good, usd: null }] }), {
    models: [{ ...good, usd: null }],
  });
  for (const nothing of [undefined, null, [], "x", {}, { models: "x" }, { models: [] }])
    assert.equal(figuresFrom(nothing), undefined, JSON.stringify(nothing));
  for (const wrong of [null, 3, { ...good, provider: "acme" }, { ...good, model: " " }])
    assert.equal(figuresFrom({ models: [wrong] }), undefined, JSON.stringify(wrong));
  const odd = { ...good, calls: "2", input: -4, output: Infinity, usd: "free", extra: "x" };
  assert.deepEqual(figuresFrom({ models: [odd], ms: -1 }), {
    models: [{ ...good, calls: 0, input: 0, output: 0, usd: null }],
  });
});
