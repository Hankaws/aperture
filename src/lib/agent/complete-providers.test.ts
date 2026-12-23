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
import type { ChatMessage } from "./complete.server.ts";

/** The module imports without extensions, as the app does: load it from a bundle. */
async function load(): Promise<typeof import("./complete.server.ts")> {
  const here = dirname(fileURLToPath(import.meta.url));
  const out = mkdtempSync(join(tmpdir(), "aperture-complete-"));
  process.on("exit", () => rmSync(out, { recursive: true, force: true }));
  await build({
    input: { complete: join(here, "complete.server.ts") },
    platform: "node",
    cwd: join(here, "../../.."),
    output: { dir: out, format: "cjs", entryFileNames: "[name].cjs" },
    logLevel: "silent",
  });
  return createRequire(join(out, "complete.cjs"))("./complete.cjs");
}
const { complete, completeStreaming } = await load();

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

test("a reply that is not JSON says what came back, not 'Unexpected token'", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response("OK\r\n", { headers: { "content-type": "text/plain" } })) as typeof fetch;
  try {
    await assert.rejects(
      complete({ provider: "openai", apiKey: "k" }, ask, false),
      /^Error: openai answered with something that is not a model's reply: "OK"\. Check the address and the model name\.$/,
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

test("a provider that was never reached was sent nothing", async () => {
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
    globalThis.fetch = to("http://nowhere.invalid/");
    await assert.rejects(complete(grok, ask, false), failure("unreachable", /xAI Grok/));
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
