import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "rolldown";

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
const { complete, completeStreaming, completeTab, budgetHost } = await load();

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
  const marked = ask.map((message) => ({ ...message, cache: true }));
  for (const [name, { url, agent, tab }] of Object.entries(OPENAI_STYLE)) {
    const provider = name as keyof typeof OPENAI_STYLE;
    const own = { provider, apiKey: "test-key" };
    const whole = anthropic({ choices: [{ message: { content: "Done." } }] });
    try {
      assert.equal((await complete(own, marked, true)).content, "Done.");
      const { messages, tools, tool_choice, ...rest } = whole.sent[0]!.body;
      assert.equal(whole.sent[0]!.url, url);
      assert.deepEqual(rest, agent, name);
      // Our cache marker is Anthropic's: OpenAI refuses a message with a field it does not know.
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
      assert.deepEqual(rest, { ...agent, stream: true }, name);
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
    const host = budgetHost({ complete, completeStreaming }, "u", "p", Date.now() + 60_000);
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
    assert.deepEqual(rest, { model: "claude-haiku-4-5", max_tokens: 40, temperature: 0.05 });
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
