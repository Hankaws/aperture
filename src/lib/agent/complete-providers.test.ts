import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type RequestListener } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "rolldown";
import type { ChatMessage, CompletionCfg } from "./complete.server.ts";
import { listPrice } from "./prices.ts";
import type { TokenUsage } from "./usage.ts";

type Providers = typeof import("./complete.server.ts") &
  typeof import("./tab.server.ts") &
  typeof import("./budget.server.ts");

/** The database, where a test needs one. */
const database: { sql?: (parts: readonly string[], ...values: unknown[]) => Promise<unknown[]> } =
  {};

/** The modules import without extensions, as the app does: load them from a bundle. */
async function load(): Promise<Providers> {
  const here = dirname(fileURLToPath(import.meta.url));
  const out = mkdtempSync(join(tmpdir(), "aperture-complete-"));
  process.on("exit", () => rmSync(out, { recursive: true, force: true }));
  await build({
    input: {
      complete: join(here, "complete.server.ts"),
      tab: join(here, "tab.server.ts"),
      budget: join(here, "budget.server.ts"),
    },
    plugins: [
      {
        name: "test-database",
        resolveId: (id) => (id === "@/lib/db" ? id : null),
        load: (id) =>
          id === "@/lib/db"
            ? "export const getSql = async () => globalThis.testDatabase.sql;"
            : null,
      },
    ],
    platform: "node",
    cwd: join(here, "../../.."),
    output: { dir: out, format: "cjs", entryFileNames: "[name].cjs" },
    logLevel: "silent",
  });
  const built = createRequire(join(out, "complete.cjs"));
  Object.assign(globalThis, { testDatabase: database });
  return { ...built("./complete.cjs"), ...built("./tab.cjs"), ...built("./budget.cjs") };
}
const { complete, completeStreaming, completeTab, budgetHost, modelOf } = await load();

type Sent = { url: string; headers: Record<string, string>; body: Record<string, unknown> };

/** Anthropic's Messages API, in memory: answers with `reply` and records each request. */
function anthropic(reply: Record<string, unknown> | unknown[] | string, status = 200) {
  const sent: Sent[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    sent.push({
      url: String(url),
      headers: init?.headers as Record<string, string>,
      body: JSON.parse(String(init?.body)),
    });
    return typeof reply === "string"
      ? new Response(reply, { headers: { "content-type": "text/event-stream" } })
      : new Response(JSON.stringify(reply), {
          status,
          headers: { "content-type": "application/json" },
        });
  }) as typeof fetch;
  return { sent, restore: () => (globalThis.fetch = real) };
}

const cfg = { provider: "anthropic" as const, apiKey: "test-key" };
const ask = [
  { role: "system" as const, content: "You fix code." },
  { role: "user" as const, content: "Show prices in dollars." },
];

test("Claude is asked on the current model, with room to think and a fallback on a decline", async () => {
  const api = anthropic({
    content: [
      { type: "thinking", thinking: "", signature: "s" },
      { type: "text", text: "Done." },
      { type: "tool_use", id: "t1", name: "set_plan", input: { entries: [] } },
    ],
    stop_reason: "tool_use",
    usage: { input_tokens: 10, output_tokens: 5 },
  });
  try {
    const out = await complete(cfg, ask, true);
    assert.equal(out.content, "Done.");
    assert.equal(out.tool_calls?.[0]?.function.name, "set_plan");
    const [req] = api.sent;
    assert.equal(req!.url, "https://api.anthropic.com/v1/messages");
    assert.equal(req!.body.model, "claude-opus-5-5");
    assert.ok(Number(req!.body.max_tokens) >= 16000);
    assert.deepEqual(req!.body.output_config, { effort: "medium" });
    assert.equal(req!.body.fallbacks, "default");
    assert.equal(req!.body.temperature, undefined);
    assert.equal(req!.body.thinking, undefined);
    assert.equal(req!.headers["anthropic-beta"], "server-side-fallback-2026-07-01");
  } finally {
    api.restore();
  }
});

test("a request Claude declines says so, instead of an empty answer", async () => {
  const api = anthropic({
    content: [],
    stop_reason: "refusal",
    stop_details: { type: "refusal", category: "cyber", explanation: "" },
  });
  try {
    await assert.rejects(
      complete(cfg, ask, false),
      /^Error: Claude declined this request \(cyber\)\./,
    );
  } finally {
    api.restore();
  }
  const stream = anthropic(
    [
      `data: ${JSON.stringify({ type: "message_start", message: {} })}`,
      `data: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: "refusal", stop_details: { category: null } } })}`,
      "",
    ].join("\n\n"),
  );
  try {
    await assert.rejects(
      completeStreaming(cfg, ask, false, () => {}),
      /^Error: Claude declined this request\. /,
    );
    assert.equal(stream.sent[0]!.body.model, "claude-opus-5-5");
    assert.equal(stream.sent[0]!.body.stream, true);
  } finally {
    stream.restore();
  }
});

test("a provider's refusal says what it said, never the key", async () => {
  const gemini = { provider: "gemini" as const, apiKey: "AIza-secret" };
  const api = anthropic(
    [
      {
        error: {
          code: 404,
          message: "models/x is not found for key AIza-secret.\n Call ListModels.",
        },
      },
    ],
    404,
  );
  try {
    await assert.rejects(
      complete(gemini, ask, false),
      (error: Error & { status?: number }) =>
        /^gemini refused the request \(404\): models\/x is not found for key \[key\]\. Call ListModels\.$/.test(
          error.message,
        ) && error.status === 404,
    );
    assert.equal(api.sent[0]!.body.model, "gemini-3.8-flash");
  } finally {
    api.restore();
  }
  const claude = anthropic(
    { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } },
    401,
  );
  try {
    await assert.rejects(
      complete(cfg, ask, false),
      /^Error: anthropic refused the request \(401\): invalid x-api-key$/,
    );
  } finally {
    claude.restore();
  }
});

/**
 * What each provider's documentation says its model takes, as of December 2026. DeepSeek
 * ended `deepseek-chat` on 24 July 2026; OpenAI ends `gpt-4o` and `gpt-4o-mini` on
 * 14 January 2027.
 */
const OPENAI_STYLE = {
  grok: {
    url: "https://api.x.ai/v1/chat/completions",
    agent: { model: "grok-4.5", temperature: 0.2, max_tokens: 1800 },
    tab: { model: "grok-4.3", reasoning_effort: "none", temperature: 0.05, max_tokens: 40 },
  },
  openai: {
    url: "https://api.openai.com/v1/chat/completions",
    // Tools and a temperature only without reasoning, and never `max_tokens`.
    agent: {
      model: "gpt-6-sol",
      reasoning_effort: "none",
      temperature: 0.2,
      max_completion_tokens: 1800,
    },
    tab: {
      model: "gpt-6-luna",
      reasoning_effort: "none",
      temperature: 0.05,
      max_completion_tokens: 40,
    },
  },
  gemini: {
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    // Thinking is always on, and counts toward the limit.
    agent: { model: "gemini-3.8-flash", max_tokens: 16000 },
    tab: { model: "gemini-3.5-flash-lite", max_tokens: 256 },
  },
  deepseek: {
    url: "https://api.deepseek.com/v1/chat/completions",
    // Thinking is on by default, and then every step has to send the thoughts back.
    agent: {
      model: "deepseek-flash",
      thinking: { type: "disabled" },
      temperature: 0.2,
      max_tokens: 1800,
    },
    tab: {
      model: "deepseek-flash",
      thinking: { type: "disabled" },
      temperature: 0.05,
      max_tokens: 40,
      stop: ["\n"],
    },
  },
} as const;

test("each provider is asked on a model it serves, with only what that model takes", async () => {
  const forClaude = { cache: true, blocks: [{ type: "thinking", signature: "sealed" }] };
  const marked = ask.map((message) => ({ ...message, ...forClaude }));
  for (const [name, { url, agent, tab }] of Object.entries(OPENAI_STYLE)) {
    const provider = name as keyof typeof OPENAI_STYLE;
    const own = { provider, apiKey: "test-key" };
    const whole = anthropic({ choices: [{ message: { content: "Done." } }] });
    try {
      assert.equal((await complete(own, marked, true)).content, "Done.");
      const { messages, tools, tool_choice, ...rest } = whole.sent[0]!.body;
      assert.equal(whole.sent[0]!.url, url);
      assert.deepEqual(rest, agent, name);
      // Claude's thoughts are for Anthropic alone, and OpenAI refuses a field it does not know.
      assert.deepEqual(messages, ask, name);
      assert.ok(Array.isArray(tools) && tools.length > 0);
      assert.equal(tool_choice, "auto");

      const line = { path: "src/price.ts", prefix: "const price = ", suffix: ";" };
      assert.equal(await completeTab(own, line), "Done.");
      const { messages: asked, ...tabbed } = whole.sent[1]!.body;
      assert.equal(whole.sent[1]!.url, url);
      assert.deepEqual(tabbed, tab, name);
      assert.equal((asked as unknown[]).length, 1);
    } finally {
      whole.restore();
    }
    const stream = anthropic(
      'data: {"choices":[{"delta":{"content":"Done."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
    );
    try {
      let text = "";
      await completeStreaming(own, marked, false, (delta) => (text += delta));
      assert.equal(text, "Done.");
      const { messages, ...rest } = stream.sent[0]!.body;
      const asked = { ...agent, stream: true, stream_options: { include_usage: true } };
      assert.deepEqual(rest, asked, name);
      assert.deepEqual(messages, ask, name);
    } finally {
      stream.restore();
    }
  }
});

test("a project's budget sets aside as much as the model may write", async () => {
  let reserved = 0;
  database.sql = async (parts, ...values) => {
    if (!parts.join("").includes("reserve_project_call")) return [];
    reserved = Number(values[2]);
    return [{ day: "2026-12-24" }];
  };
  const prompt = Math.ceil(JSON.stringify([ask, null]).length / 4);
  const whole = {
    choices: [{ message: { content: "Done." } }],
    content: [{ type: "text", text: "Done." }],
  };
  const streamed = [
    { type: "message_start", message: {}, choices: [{ delta: { content: "Done." } }] },
    { type: "message_stop", choices: [{ delta: {}, finish_reason: "stop" }] },
  ];
  const stream = [...streamed.map((event) => JSON.stringify(event)), "[DONE]"]
    .map((data) => `data: ${data}\n\n`)
    .join("");
  for (const provider of ["grok", "openai", "anthropic", "gemini", "deepseek"] as const) {
    const host = budgetHost({ complete, completeStreaming }, "u", "p");
    const own = { provider, apiKey: "test-key" };
    for (const streaming of [false, true]) {
      const api = anthropic(streaming ? stream : whole);
      try {
        await (streaming
          ? host.completeStreaming(own, ask, false, () => {})
          : host.complete(own, ask, false));
        const { max_tokens, max_completion_tokens } = api.sent[0]!.body;
        assert.equal(reserved - prompt, max_tokens ?? max_completion_tokens, provider);
      } finally {
        api.restore();
      }
    }
  }
});

test("Gemini gets its calls back as it made them, with its signature", async () => {
  const call = (id: string, path: string, extra = {}) => ({
    id,
    type: "function" as const,
    function: { name: "read_file", arguments: JSON.stringify({ path }) },
    ...extra,
  });
  const calls = [
    call("one", "a.ts", { extra_content: { google: { thought_signature: "abc" } } }),
    call("two", "b.ts"),
  ];
  // Google numbers no calls in a stream, and refuses the next step (400) without the signature.
  const chunks = [
    ...calls.map((part) => ({ delta: { tool_calls: [part] } })),
    { delta: {}, finish_reason: "tool_calls" },
  ].map((choice) => `data: ${JSON.stringify({ choices: [choice] })}\n\n`);
  const api = anthropic([...chunks, "data: [DONE]\n\n"].join(""));
  const own = { provider: "gemini" as const, apiKey: "test-key" };
  try {
    const { tool_calls } = await completeStreaming(own, ask, true, () => {});
    assert.deepEqual(tool_calls, calls);
    const next = [
      ...ask,
      { role: "assistant" as const, content: "", tool_calls },
      ...calls.map(({ id }) => ({ role: "tool" as const, tool_call_id: id, content: "code" })),
    ];
    await completeStreaming(own, next, true, () => {});
    assert.deepEqual(api.sent[1]!.body.messages, next);
  } finally {
    api.restore();
  }
});

test("Tab on Claude asks with nothing that Claude refuses, and keeps the first line", async () => {
  const api = anthropic({ content: [{ type: "text", text: "total * 1.25;\nreturn price;" }] });
  try {
    const line = { path: "src/price.ts", prefix: "const price = ", suffix: "" };
    assert.equal(await completeTab(cfg, line), "total * 1.25;");
    const { messages, ...rest } = api.sent[0]!.body;
    // A stop sequence of only white space is a 400: "each stop sequence must contain non-whitespace".
    // A temperature is one too, and thinking would use up the tokens before the line is written.
    assert.deepEqual(rest, {
      model: "claude-haiku-5-5",
      thinking: { type: "disabled" },
      max_tokens: 56,
    });
    assert.equal((messages as unknown[]).length, 1);
  } finally {
    api.restore();
  }
});

test("Tab offers one line, and nothing when the provider refuses", async () => {
  const own = { provider: "openai" as const, apiKey: "test-key" };
  const line = { path: "src/price.ts", prefix: "const price = ", suffix: "" };
  // GPT-6 takes no `stop`, so a second line can come back.
  const two = anthropic({ choices: [{ message: { content: "total * 1.25;\nreturn price;" } }] });
  try {
    assert.equal(await completeTab(own, line), "total * 1.25;");
  } finally {
    two.restore();
  }
  const gone = anthropic({ error: { message: "The model does not exist" } }, 404);
  try {
    await assert.rejects(completeTab(own, line), /^Error: Tab unavailable$/);
    assert.equal(gone.sent.length, 1);
  } finally {
    gone.restore();
  }
});

test("a reply that is not JSON says what came back, not 'Unexpected token'", async () => {
  const real = globalThis.fetch;
  const answer = (said: string) => {
    globalThis.fetch = (async () => new Response(said)) as typeof fetch;
  };
  try {
    answer("OK\r\n");
    await assert.rejects(
      complete({ provider: "openai", apiKey: "k" }, ask, false),
      /^Error: openai answered with something that is not a model's reply: "OK"\. Check the address and the model name\.$/,
    );
    // A server that repeats what it was sent.
    answer(JSON.stringify({ headers: { authorization: "Bearer sk-secret" } }));
    await assert.rejects(
      complete({ provider: "openai", apiKey: "sk-secret" }, ask, false),
      /reply: "\{"headers":\{"authorization":"Bearer \[key\]"\}\}"\./,
    );
  } finally {
    globalThis.fetch = real;
  }
});

/** What a failure is, as the retry and the second model see it. The bundle has its own classes. */
const failure = (kind: string, message: RegExp) => (error: Error & { kind?: string }) => {
  assert.equal(error.kind, kind);
  assert.match(error.message, message);
  return true;
};

const event = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;
const HALF = event({ choices: [{ delta: { content: "Hel" } }] });

/** Asks a provider whose address is answered by `listen`, over a real connection. */
async function overTheWire(listen: RequestListener, stream: boolean) {
  const server = createServer(listen).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  const real = globalThis.fetch;
  globalThis.fetch = ((_url: string, init: RequestInit) =>
    real(`http://127.0.0.1:${port}/`, init)) as typeof fetch;
  const grok = { provider: "grok" as const, apiKey: "k" };
  try {
    return await (stream
      ? completeStreaming(grok, ask, false, () => {})
      : complete(grok, ask, false));
  } finally {
    globalThis.fetch = real;
    server.close();
    server.closeAllConnections();
  }
}

test("a connection lost after the request was sent may have been charged for", async () => {
  const lost = failure(
    "broken",
    /^The connection to xAI Grok was lost before its reply was finished\. It may still charge for that step\.$/,
  );
  for (const stream of [true, false]) {
    // Before a word of the reply, and halfway through it.
    await assert.rejects(
      overTheWire((req) => req.socket.destroy(), stream),
      lost,
    );
    await assert.rejects(
      overTheWire((_req, res) => {
        res.writeHead(200, { "content-length": "9999" });
        res.write(HALF, () => setTimeout(() => res.destroy(), 20));
      }, stream),
      lost,
    );
  }
  // Closed in good order, but without the end of the reply.
  await assert.rejects(
    overTheWire((_req, res) => res.end(HALF), true),
    lost,
  );
});

test("connection and DNS failures are distinguishable from a dropped socket", async () => {
  const real = globalThis.fetch;
  const to = (url: string) =>
    ((_url: string, init: RequestInit) => real(url, init)) as unknown as typeof fetch;
  const grok = { provider: "grok" as const, apiKey: "k" };
  const gone = createServer().listen(0, "127.0.0.1");
  await new Promise((resolve) => gone.once("listening", resolve));
  const { port } = gone.address() as AddressInfo;
  await new Promise((resolve) => gone.close(resolve));
  try {
    globalThis.fetch = to(`http://127.0.0.1:${port}/`);
    await assert.rejects(complete(grok, ask, false), (error: Error & { cause?: unknown }) => {
      // The cause stays the connection's own error: Aperture Bot reads its code.
      assert.equal((error.cause as { code?: string }).code, "ECONNREFUSED");
      return failure("unreachable", /^Could not reach xAI Grok\.$/)(error);
    });
    // A proxy can turn a missing domain into a socket failure after the request was sent.
    for (const code of ["ENOTFOUND", "EAI_AGAIN", "UND_ERR_SOCKET"]) {
      globalThis.fetch = (async () => {
        throw new TypeError("fetch failed", { cause: { code } });
      }) as typeof fetch;
      await assert.rejects(
        complete(grok, ask, false),
        failure(code === "UND_ERR_SOCKET" ? "broken" : "unreachable", /xAI Grok/),
      );
    }
    globalThis.fetch = (async () => {
      throw new TypeError("fetch failed", { cause: { code: "CERT_HAS_EXPIRED" } });
    }) as typeof fetch;
    await assert.rejects(complete(grok, ask, false), failure("untrusted", /xAI Grok/));
  } finally {
    globalThis.fetch = real;
  }
});

test("a stop is a stop, not a lost connection", async () => {
  const real = globalThis.fetch;
  const ctrl = new AbortController();
  globalThis.fetch = (async () => {
    ctrl.abort();
    throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
  }) as typeof fetch;
  try {
    await assert.rejects(
      complete({ provider: "grok", apiKey: "k" }, ask, false, ctrl.signal),
      /^TypeError: fetch failed$/,
    );
  } finally {
    globalThis.fetch = real;
  }
});

test("an answer of 200 that carries an error is a failure, and not a free one", async () => {
  const body = { error: { code: 502, message: "Provider returned error for k-secret" } };
  const api = anthropic(body);
  try {
    await assert.rejects(
      complete({ provider: "openai", apiKey: "k-secret" }, ask, false),
      failure(
        "broken",
        /^OpenAI GPT stopped partway: Provider returned error for \[key\]\. It may/,
      ),
    );
  } finally {
    api.restore();
  }
});

test("Claude's stream: an error, a missing end and the length limit are each told apart", async () => {
  const start = { type: "message_start", message: {} };
  const said = { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hi" } };
  const busy = { type: "error", error: { type: "overloaded_error", message: "Overloaded" } };
  const ended = (stop_reason: string) => [
    { type: "message_delta", delta: { stop_reason } },
    { type: "message_stop" },
  ];
  const stream = async (...events: unknown[]) => {
    const api = anthropic(events.map(event).join(""));
    try {
      return await completeStreaming(cfg, ask, false, () => {});
    } finally {
      api.restore();
    }
  };
  assert.equal((await stream(start, said, ...ended("end_turn"))).content, "Hi");
  assert.equal((await stream(start, said, ...ended("max_tokens"))).cut, true);
  await assert.rejects(
    stream(busy),
    failure("busy", /^Anthropic Claude refused the request \(529\)/),
  );
  await assert.rejects(stream(start, said, busy), failure("broken", /stopped partway: Overloaded/));
  await assert.rejects(stream(start, said), failure("broken", /was lost before its reply/));
});

/** A run that a model of `provider` began, handed to another provider's. */
async function handedTo(
  provider: "anthropic" | "openai" | "gemini" | "grok",
  steps: ChatMessage[],
) {
  const api = anthropic({
    choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
    content: [{ type: "text", text: "ok" }],
  });
  try {
    await complete({ provider, apiKey: "k" }, [...ask, ...steps], false);
    return api.sent[0]!.body.messages as Array<Record<string, unknown>>;
  } finally {
    api.restore();
  }
}
const step = (id: string, args: string, extra_content?: unknown): ChatMessage[] => [
  {
    role: "assistant",
    content: "",
    tool_calls: [
      {
        id,
        type: "function",
        function: { name: "grep", arguments: args },
        ...(extra_content ? { extra_content } : {}),
      },
    ],
  },
  { role: "tool", tool_call_id: id, content: `found for ${args}` },
];

test("Claude takes over a run whose calls have ids and arguments it would refuse", async () => {
  // Kimi numbers its calls per tool, and starts again in every step.
  const messages = await handedTo("anthropic", [
    ...step("functions.grep:0", '{"q":"a"}'),
    ...step("functions.grep:0", '{"q":"b"}'),
    ...step("toolu_01", '{"q":'),
  ]);
  const blocks = messages.flatMap((m) => (Array.isArray(m.content) ? m.content : []));
  const calls = blocks.filter((b) => b.type === "tool_use");
  const results = blocks.filter((b) => b.type === "tool_result");
  assert.deepEqual(
    calls.map((c) => c.input),
    [{ q: "a" }, { q: "b" }, {}],
  );
  assert.equal(new Set(calls.map((c) => c.id)).size, 3);
  for (const [i, call] of calls.entries()) {
    assert.match(call.id, /^[a-zA-Z0-9_-]+$/);
    assert.equal(results[i]!.tool_use_id, call.id);
  }
  assert.equal(calls[2]!.id, "toolu_01", "an id that fits is left alone");
});

test("OpenAI takes over a run whose call ids are too long for it", async () => {
  const long = `call_${"x".repeat(60)}`;
  const messages = await handedTo(
    "openai",
    step(long, "{}", { google: { thought_signature: "s" } }),
  );
  const [asked, answer] = messages.slice(-2) as [ChatMessage, ChatMessage];
  assert(asked.tool_calls![0]!.id.length <= 40);
  assert.equal(answer.tool_call_id, asked.tool_calls![0]!.id);
  assert(!("extra_content" in asked.tool_calls![0]!), "Google's signature is for Google");
});

test("Gemini gets its signatures back, and a stand-in for the calls of another model", async () => {
  const signature = { google: { thought_signature: "abc" } };
  const messages = await handedTo("gemini", [
    ...step("one", "{}", signature),
    ...step("two", "{}"),
  ]);
  const sent = messages.flatMap((m) => (m as ChatMessage).tool_calls ?? []);
  assert.deepEqual(
    sent.map((call) => call.extra_content),
    [signature, { google: { thought_signature: "skip_thought_signature_validator" } }],
  );
});

test("the prompt-cache marker is only sent where it means something", async () => {
  const marked: ChatMessage[] = [{ role: "user", content: "Go on", cache: true }];
  const plain = await handedTo("grok", marked);
  assert(plain.every((message) => !("cache" in message)));
  const [last] = (await handedTo("anthropic", marked)).slice(-1);
  assert.deepEqual(last!.content, [
    { type: "text", text: "Go on", cache_control: { type: "ephemeral" } },
  ]);
});

/** What a call told of its use while it ran, and how it ended. */
async function useOf(
  own: CompletionCfg,
  reply: Record<string, unknown> | string,
): Promise<{ told: TokenUsage[]; last?: TokenUsage; error?: Error & { kind?: string } }> {
  const api = anthropic(reply);
  const told: TokenUsage[] = [];
  const heard = { ...own, onUsage: (usage: TokenUsage) => told.push(usage) };
  try {
    const { usage } = await (typeof reply === "string"
      ? completeStreaming(heard, ask, false, () => {})
      : complete(heard, ask, false));
    return { told, last: usage };
  } catch (error) {
    return { told, error: error as Error };
  } finally {
    api.restore();
  }
}
const chunk = (content: string, usage: unknown = null, finish_reason: string | null = null) =>
  event({ choices: [{ delta: { content }, finish_reason }], usage });
const DONE = "data: [DONE]\n\n";
const GPT = { provider: "openai" as const, apiKey: "k" };

test("a reply says what it used, whole or as a stream", async () => {
  const usage = { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 };
  const used = { input: 100, output: 20 };
  const choices = [{ message: { content: "Hello" }, finish_reason: "stop" }];
  assert.deepEqual(await useOf(GPT, { choices, usage }), { told: [used], last: used });
  // It comes after the end of the text, in a chunk of its own.
  const own = [chunk("Hello"), chunk("", null, "stop"), event({ choices: [], usage }), DONE];
  assert.deepEqual(await useOf(GPT, own.join("")), { told: [used], last: used });
  // Or in every chunk, each time for the whole reply so far.
  const first = chunk("Hel", { prompt_tokens: 100, completion_tokens: 3 });
  const each = await useOf(GPT, [first, chunk("lo", usage, "stop"), DONE].join(""));
  assert.deepEqual(each, { told: [{ input: 100, output: 3 }, used], last: used });
  assert.deepEqual(await useOf(GPT, { choices }), { told: [], last: undefined });
});

test("a reply that nobody gets still says what it used", async () => {
  const usage = { prompt_tokens: 100, completion_tokens: 3 };
  const used = [{ input: 100, output: 3 }];
  const filtered = [{ message: { content: "" }, finish_reason: "content_filter" }];
  const declined = await useOf(GPT, { choices: filtered, usage });
  assert.deepEqual([declined.told, declined.error?.kind], [used, "declined"]);
  const cut = await useOf(GPT, chunk("Hel", usage));
  assert.deepEqual([cut.told, cut.error?.kind], [used, "broken"]);
});

test("Claude counts the prompt when it begins and the rest when it ends", async () => {
  const start = event({
    type: "message_start",
    message: {
      model: "claude-opus-5-5",
      usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 1 },
    },
  });
  const said = event({
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "Hi" },
  });
  const end = (usage: unknown, stop_reason = "end_turn") =>
    event({ type: "message_delta", delta: { stop_reason }, usage }) +
    event({ type: "message_stop" });
  const begun = { input: 100, output: 1, cached: 90, model: "claude-opus-5-5" };

  // A field that says nothing does not undo what was said before.
  const usage = { output_tokens: 40, input_tokens: null };
  const whole = await useOf(cfg, start + said + end(usage));
  assert.deepEqual(whole, { told: [begun, { ...begun, output: 40 }], last: whole.told[1] });
  const cut = await useOf(cfg, start + said);
  assert.deepEqual([cut.told, cut.error?.kind], [[begun], "broken"]);
  const refused = await useOf(cfg, start + end(usage, "refusal"));
  assert.deepEqual([refused.told.length, refused.error?.kind], [2, "declined"]);

  // Declined halfway, and answered by the model that stands in.
  const fallback = event({
    type: "content_block_start",
    index: 1,
    content_block: { type: "fallback", to: { model: "claude-opus-4-8" } },
  });
  const tries = [
    { type: "message", input_tokens: 100, output_tokens: 7 },
    { type: "fallback_message", input_tokens: 110, output_tokens: 40 },
  ];
  const both = await useOf(cfg, start + said + fallback + end({ iterations: tries }));
  assert.deepEqual(both.last, { input: 210, output: 47, model: "claude-opus-4-8" });
});

test("someone's own server that takes no extra field is asked without it from then on", async () => {
  const asked: boolean[] = [];
  let refusal = (field: boolean): number => (field ? 422 : 200);
  const listen: RequestListener = async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    const field = "stream_options" in (JSON.parse(body) as object);
    asked.push(field);
    const status = refusal(field);
    res.writeHead(status);
    if (status === 200) res.end(chunk("Hello", null, "stop") + DONE);
    else res.end(JSON.stringify({ error: { message: field ? "extra field" : "no such model" } }));
  };
  const servers = [createServer(listen), createServer(listen)];
  const say = async (server: (typeof servers)[number]) => {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
    const own = { provider: "custom" as const, apiKey: "k", base, model: "mine" };
    return (await completeStreaming(own, ask, false, () => {})).content;
  };
  try {
    for (const server of servers)
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const [strict, other] = servers as [(typeof servers)[number], (typeof servers)[number]];
    assert.equal(await say(strict), "Hello");
    assert.equal(await say(strict), "Hello");
    assert.deepEqual(asked.splice(0), [true, false, false]);
    // Refused without it too: the first refusal stands, and nothing is learned.
    refusal = () => 400;
    await assert.rejects(say(other), /extra field/);
    await assert.rejects(say(other), /extra field/);
    assert.deepEqual(asked, [true, false, true, false]);
  } finally {
    for (const server of servers) server.close();
  }
  // One of the five providers knows the field. A refusal is about something else.
  const api = anthropic({ error: { message: "no such model" } }, 400);
  try {
    await assert.rejects(
      completeStreaming(GPT, ask, false, () => {}),
      /no such model/,
    );
    assert.equal(api.sent.length, 1);
  } finally {
    api.restore();
  }
});

test("every model the agent asks for has a price", () => {
  for (const provider of ["grok", "openai", "anthropic", "gemini", "deepseek"] as const) {
    const price = listPrice(modelOf(provider), { input: 1000, output: 1000 });
    assert.ok(price && price > 0, `${modelOf(provider)} is missing in prices.ts`);
  }
});
