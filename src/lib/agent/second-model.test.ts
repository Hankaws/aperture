import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { ChatMessage, Completion, CompletionCfg } from "./complete.server.ts";
import { journaledHost } from "./journal.ts";
import type { LoopHost } from "./loop.ts";
import { ProviderFailure, type FailureKind } from "./provider-failure.ts";
import { retryingHost } from "./provider-retry.ts";
import { secondModelHost, type SecondSource } from "./second-model.ts";

const GROK: CompletionCfg = { provider: "grok", apiKey: "first" };
const SECRET: ChatMessage[] = [{ role: "user", content: "const secret = 1;" }];
const NOTE =
  "xAI Grok was busy, so OpenAI GPT, this project's second model, went on with this run. Your code was sent to OpenAI GPT too.";

type Reply = Completion | Error;
const fails = (kind: FailureKind) => new ProviderFailure(kind, `It was ${kind}.`);

/** A run with two models that answer from a list, and a record of all that each was sent. */
function run(options: {
  first: Reply[];
  second?: Reply[];
  /** What the project has at each look; the last one stays. */
  chosen?: Array<SecondSource | null | Error>;
  refuse?: string;
  cfg?: CompletionCfg;
  secondCfg?: CompletionCfg;
  left?: number;
  onChoose?: () => void;
  onOpen?: () => void;
}) {
  const sent = { first: [] as unknown[], second: [] as unknown[] };
  const log: string[] = [];
  const looks = [...(options.chosen ?? ["openai"])];
  const model = (who: "first" | "second", replies: Reply[], before = () => {}): LoopHost => {
    const answer = async (cfg: CompletionCfg, messages: ChatMessage[]) => {
      before();
      sent[who].push([cfg.apiKey, messages]);
      const reply = replies.shift();
      assert(reply, `The ${who} model was asked once more than expected`);
      if (reply instanceof Error) throw reply;
      return reply;
    };
    return { complete: answer, completeStreaming: answer };
  };
  const deadline = Date.now() + (options.left ?? 200_000);
  const opened: SecondSource[] = [];
  const host = secondModelHost(
    retryingHost(model("first", options.first), deadline),
    {
      chosen: async () => {
        options.onChoose?.();
        const look = looks.length > 1 ? looks.shift()! : looks[0]!;
        if (look instanceof Error) throw look;
        return look;
      },
      open: async (source, sending) => {
        opened.push(source);
        options.onOpen?.();
        if (options.refuse) return { error: options.refuse };
        return {
          cfg: options.secondCfg ?? { provider: source, apiKey: "second" },
          host: retryingHost(model("second", options.second ?? [], sending), deadline),
        };
      },
    },
    deadline,
    (note) => log.push(note),
  );
  const ask = (messages = SECRET, signal?: AbortSignal) =>
    host.completeStreaming(options.cfg ?? GROK, messages, true, () => {}, signal);
  return { host, ask, sent, log, opened };
}

/** Lets the waits between retries pass at once. */
async function hurried<T>(t: TestContext, work: () => Promise<T>): Promise<T> {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let settled = false;
  const result = work().finally(() => (settled = true));
  result.catch(() => undefined);
  while (!settled) {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.runAll();
  }
  t.mock.timers.reset();
  return result;
}

/** For every failure: how often the first model is asked, and whether the second one is at all. */
const RULES: Record<FailureKind, [attempts: number, handedOver: boolean]> = {
  busy: [3, true],
  fault: [3, true],
  unreachable: [3, true],
  untrusted: [1, true],
  credit: [1, true],
  key: [1, false],
  request: [1, false],
  timeout: [1, false],
  broken: [1, false],
  declined: [1, false],
  limit: [1, false],
  other: [1, false],
};

for (const [name, [attempts, handedOver]] of Object.entries(RULES)) {
  const kind = name as FailureKind;
  const always = () => Array.from({ length: attempts }, () => fails(kind));

  test(`${kind}: asked ${attempts}×, then ${handedOver ? "the second model" : "stop"}`, async (t) => {
    const { ask, sent, log } = run({ first: always(), second: [{ content: "From the second" }] });
    const result = await hurried(t, () => ask().catch((error: Error) => error));
    assert.equal(sent.first.length, attempts);
    if (handedOver) {
      assert(!(result instanceof Error));
      assert.equal(result.content, "From the second");
      assert.match(
        result.note!,
        /^xAI Grok .+, so OpenAI GPT, this project's second model, went on/,
      );
      assert.deepEqual(sent.second, [["second", SECRET]]);
      assert.deepEqual(log, [result.note]);
    } else {
      assert(result instanceof ProviderFailure && result.kind === kind);
      assert.equal(result.note, undefined);
      assert.deepEqual(sent.second, []);
      assert.deepEqual(log, []);
    }
  });

  test(`${kind}: with no second model picked, no other provider is involved`, async (t) => {
    const { ask, opened, sent, log } = run({ first: always(), chosen: [null] });
    const result = await hurried(t, () => ask().catch((error: Error) => error));
    assert(result instanceof ProviderFailure && result.kind === kind);
    assert.equal(result.note, undefined);
    assert.equal(sent.first.length, attempts);
    assert.deepEqual([opened, sent.second, log], [[], [], []]);
  });
}

test("once in use it stays, and turning it off counts from the next step", async () => {
  const { ask, sent, log, opened } = run({
    first: [{ content: "1" }, fails("credit"), { content: "4" }],
    second: [{ content: "2" }, { content: "3" }],
    chosen: ["openai", "openai", null],
  });
  const replies = [await ask(), await ask(), await ask(), await ask()];
  assert.deepEqual(
    replies.map((reply) => reply.content),
    ["1", "2", "3", "4"],
  );
  assert.deepEqual(
    replies.map((reply) => Boolean(reply.note)),
    [false, true, true, false],
  );
  assert.equal(sent.first.length, 3, "the first model is not tried again before every step");
  assert.deepEqual(opened, ["openai"]);
  assert.equal(log.length, 1, "said once");
});

test("another choice in the middle of a run is opened like the first one was", async () => {
  const { ask, opened } = run({
    first: [fails("credit"), fails("credit")],
    second: [{ content: "1" }, { content: "2" }],
    chosen: ["openai", "gemini", "gemini"],
  });
  assert.match((await ask()).note!, /sent to OpenAI GPT too/);
  assert.match((await ask()).note!, /sent to Google Gemini too/);
  assert.deepEqual(opened, ["openai", "gemini"]);
});

test("when it cannot take over, the first failure stands and says why", async () => {
  const cases: Array<[Parameters<typeof run>[0], ChatMessage[], RegExp]> = [
    [{ first: [], chosen: ["grok"] }, SECRET, /It is the same as the first\.$/],
    [
      { first: [], chosen: ["deepseek"] },
      [
        {
          role: "user",
          content: "?",
          images: [{ name: "a.png", mediaType: "image/png", data: "" }],
        },
      ],
      /It cannot see the attached images\.$/,
    ],
    [{ first: [], refuse: "No GPT key on this account." }, SECRET, /No GPT key on this account\.$/],
    [{ first: [], left: 5_000 }, SECRET, /There was no time left for it\.$/],
  ];
  for (const [options, messages, why] of cases) {
    const { ask, sent, log } = run({ ...options, first: [fails("credit")] });
    await assert.rejects(ask(messages), (error: ProviderFailure) => {
      assert.equal(error.message, "It was credit.");
      assert.match(error.note!, /^This project's second model could not take over\. /);
      assert.match(error.note!, why);
      return true;
    });
    assert.deepEqual([sent.second, log], [[], []]);
  }
});

test("a choice that cannot be read is no choice", async () => {
  const { ask, opened } = run({ first: [fails("credit")], chosen: [new Error("database down")] });
  await assert.rejects(ask(), /^Error: It was credit\.$/);
  assert.deepEqual(opened, []);
});

test("a run that was stopped is not handed over", async () => {
  const { ask, opened } = run({ first: [fails("credit")] });
  await assert.rejects(ask(SECRET, AbortSignal.abort()));
  assert.deepEqual(opened, []);
});

test("both fail: the message says where the code went, and there is no third try", async () => {
  const reached = run({ first: [fails("credit")], second: [fails("broken")] });
  await assert.rejects(reached.ask(), (error: ProviderFailure) => {
    assert.equal(error.kind, "broken");
    assert.equal(
      error.note,
      "xAI Grok was out of credit or at a spending limit, so OpenAI GPT, this project's second model, went on with this run. Your code was sent to OpenAI GPT too.",
    );
    return true;
  });
  assert.equal(reached.sent.first.length, 1);

  // Its certificate was refused, so nothing was sent.
  const unreached = run({ first: [fails("credit")], second: [fails("untrusted")] });
  await assert.rejects(unreached.ask(), (error: ProviderFailure) => {
    assert.equal(
      error.note,
      "xAI Grok was out of credit or at a spending limit, and OpenAI GPT, this project's second model, could not take over.",
    );
    return true;
  });

  // Unless an earlier step had already been answered by it.
  const later = run({
    first: [fails("credit")],
    second: [{ content: "1" }, fails("untrusted")],
  });
  await later.ask();
  await assert.rejects(later.ask(), (error: ProviderFailure) => {
    assert.match(error.note!, /Your code was sent to OpenAI GPT too\.$/);
    return true;
  });
});

test("a budget that stops the second model stops it before the code leaves", async () => {
  const deadline = Date.now() + 200_000;
  const said: string[] = [];
  const host = secondModelHost(
    { complete: () => Promise.reject(fails("credit")) } as unknown as LoopHost,
    {
      chosen: async () => "openai",
      open: async () => ({
        cfg: { provider: "openai", apiKey: "second" },
        // As budget.server.ts does it: refused before `sending` is called.
        host: { complete: () => Promise.reject(fails("limit")) } as unknown as LoopHost,
      }),
    },
    deadline,
    (note) => said.push(note),
  );
  await assert.rejects(host.complete(GROK, SECRET, false), (error: ProviderFailure) => {
    assert.match(error.note!, /could not take over\.$/);
    return true;
  });
  assert.deepEqual(said, []);
});

test("an endpoint of the person's own is named by its address", async () => {
  const own = { provider: "custom" as const, apiKey: "k", base: "https://openrouter.ai/api/v1" };
  const from = run({ first: [fails("credit")], second: [{ content: "1" }], cfg: own });
  assert.match((await from.ask()).note!, /^openrouter\.ai was out of credit/);
  const to = run({
    first: [fails("credit")],
    second: [{ content: "1" }],
    chosen: ["custom"],
    secondCfg: own,
  });
  assert.match((await to.ask()).note!, /Your code was sent to openrouter\.ai too\.$/);
});

test("a server that carries on the run still knows that the second model was used", async (t) => {
  const rows = new Map<string, string>();
  const journal = () => ({
    saved: new Map([...rows].map(([step, text]) => [step, JSON.parse(text) as unknown])),
    save: async (step: string, result: unknown) => {
      rows.set(step, JSON.stringify(result));
    },
  });
  const busy = [fails("busy"), fails("busy"), fails("busy")];
  const before = run({ first: busy, second: [{ content: "1" }] });
  await hurried(t, () =>
    journaledHost(before.host, journal()).completeStreaming(GROK, SECRET, true, () => {}),
  );
  const after = run({ first: [], second: [] });
  const replayed = await journaledHost(after.host, journal()).completeStreaming(
    GROK,
    SECRET,
    true,
    () => {},
  );
  assert.deepEqual(replayed, { content: "1", note: NOTE });
  assert.deepEqual([after.sent.first, after.sent.second], [[], []]);
});

test("Stop while checking the project choice prevents opening a backup", async () => {
  const ctrl = new AbortController();
  const { ask, opened } = run({ first: [fails("credit")], onChoose: () => ctrl.abort() });
  await assert.rejects(ask(SECRET, ctrl.signal), { name: "AbortError" });
  assert.deepEqual(opened, []);
});

test("opening the backup can consume the remaining step budget", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000000 });
  const failure = fails("credit");
  const { ask, sent, log } = run({
    first: [failure],
    second: [{ content: "late" }],
    onOpen: () => t.mock.timers.tick(200001),
  });
  await assert.rejects(ask(), (error) => error === failure);
  assert.match(failure.note ?? "", /no time left/);
  assert.deepEqual(sent.second, []);
  assert.deepEqual(log, []);
});

for (const choice of ["openai", null] as const) {
  test(`slow backup recheck skips a late request when choice is ${choice}`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1000000 });
    let checks = 0;
    const { ask, sent } = run({
      first: [fails("credit"), { content: "late primary" }],
      second: [{ content: "ok" }, { content: "late backup" }],
      chosen: ["openai", choice],
      onChoose: () => {
        if (++checks === 2) t.mock.timers.tick(185000);
      },
    });
    assert.equal((await ask()).content, "ok");
    await assert.rejects(ask(), /time left/);
    assert.equal(sent.first.length, 1);
    assert.equal(sent.second.length, 1);
  });
}
