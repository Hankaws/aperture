import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "rolldown";
import { CHAT_LIMITS, runBotChat, type BotChatGithub } from "../bot/chat.ts";
import { claudeReply, type ClaudeBlock } from "./claude-blocks.ts";
import { compactLoopMessages } from "./compact.ts";
import type { ChatMessage } from "./complete.server.ts";
import type { AgentStreamEvent } from "./events.ts";
import type { LoopHost } from "./loop.ts";
import type { AgentInput } from "./types.ts";
import type { TokenUsage } from "./usage.ts";

const root = fileURLToPath(new URL("../../..", import.meta.url));

/** The loop and the requests use the app's `@/` paths, which only a bundler resolves. */
async function load() {
  const cache = join(root, "node_modules/.cache");
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, "claude-blocks-test-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const here = dirname(fileURLToPath(import.meta.url));
  await build({
    input: {
      loop: join(here, "loop.ts"),
      complete: join(here, "complete.server.ts"),
      journal: join(here, "journal.ts"),
    },
    platform: "node",
    cwd: root,
    external: ["typescript"],
    output: { dir, format: "esm", entryFileNames: "[name].mjs" },
    logLevel: "silent",
  });
  const from = (name: string) => import(pathToFileURL(join(dir, name)).href);
  const { runLoop } = (await from("loop.mjs")) as typeof import("./loop.ts");
  const { complete, completeStreaming } = (await from(
    "complete.mjs",
  )) as typeof import("./complete.server.ts");
  const { journaledHost } = (await from("journal.mjs")) as typeof import("./journal.ts");
  return { runLoop, complete, completeStreaming, journaledHost };
}
const { runLoop, complete, completeStreaming, journaledHost } = await load();

type Block = ClaudeBlock & { type: string };
type Wire = {
  system: string | Block[];
  tools?: unknown[];
  tool_choice?: { type: string };
  messages: Array<{ role: string; content: string | Block[] }>;
  cache_control?: object;
  stream?: boolean;
};

const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
const listed = (content: string | Block[]) =>
  typeof content === "string" ? [{ type: "text", text: content }] : content;
/** A block as Anthropic compares it: where the cache is marked is not part of it. */
const bare = ({ cache_control: _marked, ...block }: Block) => block;
const thoughtsIn = (wire: Wire) =>
  wire.messages.flatMap((m) => listed(m.content)).filter((block) => block.type === "thinking");

/**
 * Anthropic, as its documents describe it. A thought is sealed to the system prompt, the tools
 * and all that was said before it, and to the thought before it; a request with one that no
 * longer fits is refused. So is an empty text, a call without its result, and a fifth mark for
 * the cache. What an earlier request had up to one of its marks is read back.
 */
function anthropic(replies: Block[][], forgetsAt = Infinity) {
  const asked: Array<{ wire: Wire; read: number; written: number; plain: number }> = [];
  const refused: string[] = [];
  const kept = new Map<string, number>();
  const sealed = (said: string, before: string) =>
    `${digest([said, asked.length >= forgetsAt])}/${digest(before)}`;

  function check(wire: Wire) {
    const tokens = (value: unknown) => Math.ceil(JSON.stringify(value).length / 4);
    let said = digest([listed(wire.system).map(bare), wire.tools ?? []]);
    let thought = "";
    let prefix = said;
    let total = tokens([wire.system, wire.tools ?? []]);
    const marks = listed(wire.system).some((block) => block.cache_control) ? [0] : [];
    /** How much there is up to each block, for the cache. */
    const upTo = [{ prefix, total }];
    const open = new Set<unknown>();
    const blocks = wire.messages.flatMap(({ role, content }) =>
      listed(content).map((block) => ({ role, block })),
    );
    for (const { role, block } of blocks) {
      if (block.type === "text" && !String(block.text).trim())
        return "text content blocks must contain non-whitespace text";
      if (
        role === "user" &&
        (block.type === "tool_result" ? !open.has(block.tool_use_id) : open.size)
      )
        return "`tool_use` ids were found without `tool_result` blocks immediately after";
      open.delete(block.tool_use_id);
      if (block.type === "tool_use") open.add(block.id);
      if (block.type === "thinking") {
        if (block.thinking !== "") return "thinking blocks cannot be modified";
        const [own, before] = sealed(said, thought).split("/");
        const [ownSeal, beforeSeal] = String(block.signature).split("/");
        if (own !== ownSeal || (thought && before !== beforeSeal))
          return "The block is bound to a different conversation";
        thought = String(block.signature);
      } else said = digest([said, role, bare(block)]);
      prefix = digest([prefix, role, bare(block)]);
      total += block.type === "thinking" ? 300 : tokens(block);
      upTo.push({ prefix, total });
      if (block.cache_control) marks.push(upTo.length - 1);
    }
    if (open.size || blocks.at(-1)?.role !== "user") return "The conversation must end with a user";
    if (wire.messages.some((m) => m.content.length === 0)) return "messages must have content";
    if (wire.cache_control) marks.push(upTo.length - 1);
    if (new Set(marks).size > 4) return "A maximum of 4 blocks with cache_control";
    if (blocks.some(({ block }) => block.type === "tool_use") && !wire.tools?.length)
      return "Requests which include `tool_use` or `tool_result` blocks must define tools";
    return { said, thought, total, marks, upTo };
  }

  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const wire = JSON.parse(String(init.body)) as Wire;
    const found = check(wire);
    if (typeof found === "string") {
      refused.push(found);
      const error = { type: "invalid_request_error", message: found };
      return Response.json({ type: "error", error }, { status: 400 });
    }
    const end = Math.max(...found.marks, -1);
    const before = found.upTo.slice(0, end + 1);
    const read = Math.max(0, ...before.map((at) => kept.get(at.prefix) ?? 0));
    for (const mark of found.marks) kept.set(found.upTo[mark]!.prefix, found.upTo[mark]!.total);
    const written = (before.at(-1)?.total ?? 0) - read;
    const plain = found.total - read - written;
    const reply = replies[asked.length];
    assert(reply, "Claude was asked once more than expected");

    let { said, thought } = found;
    /** What another model goes on from: only the words. */
    let words = said;
    const content = reply.map((block, i) => {
      if (block.type === "fallback") [said, thought] = [words, found.thought];
      if (block.type === "tool_use") block = { ...block, id: `toolu_${asked.length}_${i}` };
      if (block.type === "thinking") {
        thought = sealed(said, thought);
        return { type: "thinking", thinking: "", signature: thought };
      }
      if (block.type === "text" && !String(block.text).trim()) return block;
      said = digest([said, "assistant", block]);
      if (block.type !== "tool_use") words = digest([words, "assistant", block]);
      return block;
    });
    asked.push({ wire, read, written, plain });
    const usage = {
      input_tokens: plain,
      cache_read_input_tokens: read,
      cache_creation_input_tokens: written,
      output_tokens: 10,
    };
    const stop_reason = content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn";
    if (!wire.stream)
      return Response.json({ content, usage, stop_reason, model: "claude-opus-5-5" });
    const events = [
      { type: "message_start", message: { model: "claude-opus-5-5", usage } },
      ...content.flatMap((block: Block, index) => {
        const { type, text, signature, input } = block;
        const json = JSON.stringify(input) ?? "";
        const [empty, ...parts] =
          type === "text"
            ? [{ text: "" }, { type: "text_delta", text }]
            : type === "thinking"
              ? [{ signature: "" }, { type: "signature_delta", signature }]
              : type === "tool_use"
                ? [
                    { input: {} },
                    { type: "input_json_delta", partial_json: json.slice(0, 5) },
                    { type: "input_json_delta", partial_json: json.slice(5) },
                  ]
                : [{}];
        return [
          { type: "content_block_start", index, content_block: { ...block, ...empty } },
          ...parts.map((delta) => ({ type: "content_block_delta", index, delta })),
          { type: "content_block_stop", index },
        ];
      }),
      { type: "message_delta", delta: { stop_reason }, usage: { output_tokens: 10 } },
      { type: "message_stop" },
    ];
    return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""));
  }) as typeof fetch;
  return { asked, refused, restore: () => (globalThis.fetch = real) };
}

const thinks: Block = { type: "thinking" };
const says = (text: string): Block => ({ type: "text", text });
const calls = (name: string, input: object): Block => ({ type: "tool_use", name, input });
const reads = (path: string) => calls("read_file", { path });
const edits = calls("propose_edit", {
  path: "src/price.ts",
  search: "price = 1",
  replace: "price = 2",
  description: "Raise the price",
  confidence: 0.95,
});
const FILES = [
  { path: "src/price.ts", content: "export const price = 1;\n" },
  { path: "src/shop.ts", content: 'export const shop = "tea";\n' },
  { path: "src/tax.ts", content: "export const tax = 0.25;\n" },
];

const cfg = { provider: "anthropic" as const, apiKey: "test-key" };
/** One build turn with Claude, on `host` if not the plain one. */
async function run(
  input: Partial<AgentInput> = {},
  host: LoopHost = { complete, completeStreaming },
) {
  const events: AgentStreamEvent[] = [];
  const used: TokenUsage[] = [];
  const result = await runLoop(
    {
      mode: "composer",
      phase: "build",
      approvedPlan: [{ content: "Make the change", status: "pending" }] as never,
      instruction: "Raise the price to 2.",
      history: [],
      files: FILES,
      unattended: true,
      ...input,
    },
    { ...cfg, userId: "u", onUsage: (usage) => used.push(usage) },
    (event) => events.push(event),
    undefined,
    host,
  );
  return { result, events, used };
}

test("a reply keeps its thoughts in their place, and one without any is only words and calls", () => {
  const thought = { type: "thinking", thinking: "", signature: "s1" };
  const hidden = { type: "redacted_thinking", data: "x" };
  const call = { type: "tool_use", id: "t1", name: "grep", input: { q: "a" } };
  const content = [thought, hidden, says("Looking."), { ...thought, signature: "s2" }, call];
  assert.deepEqual(claudeReply(content), {
    content: "Looking.",
    tool_calls: [
      { id: "t1", type: "function", function: { name: "grep", arguments: '{"q":"a"}' } },
    ],
    blocks: content,
  });
  assert.deepEqual(claudeReply([says("Do"), says("ne.")]), { content: "Done." });
  // Anthropic refuses a text with nothing in it, its own too.
  assert.deepEqual(claudeReply([thought, says("\n\n"), call]).blocks, [thought, call]);
  // The length limit came in the middle of a thought.
  const cut = [thought, says("Now "), { type: "thinking", thinking: "", signature: "" }];
  assert.deepEqual(claudeReply(cut), { content: "Now " });
  // Half a call stays half a call, so that it does not run.
  const half = new Map([[call, '{"q":']]);
  assert.equal(claudeReply([call], half).tool_calls![0]!.function.arguments, '{"q":');
});

test("each step gives Claude all of its thoughts back, and reads back what was sent before", async () => {
  const api = anthropic([
    [thinks, says("I will look."), reads("src/shop.ts"), reads("src/tax.ts")],
    [thinks, thinks, reads("src/price.ts")],
    [thinks, edits],
  ]);
  try {
    const { result, used } = await run();
    assert(result.ok, "ok" in result && !result.ok ? result.error : "");
    assert.equal(result.edits[0]!.newText, "export const price = 2;\n");
    assert.deepEqual(api.refused, []);
    assert.deepEqual(
      api.asked.map(({ wire }) => thoughtsIn(wire).length),
      [0, 1, 3],
    );
    // Two reads at once come back together, which is how Claude goes on reading several at once.
    const results = listed(api.asked[1]!.wire.messages.at(-1)!.content);
    assert.deepEqual(
      results.map((block) => block.type),
      ["tool_result", "tool_result"],
    );
    const [first, second, third] = api.asked;
    assert.equal(first!.read, 0);
    assert.equal(second!.read, first!.written, "the second step reads back all of the first");
    assert.equal(third!.read, second!.read + second!.written);
    assert(
      api.asked.every(({ plain }) => plain === 0),
      "and what is new is kept for the next one",
    );
    assert.equal(used.at(-1)!.cached, third!.read);
  } finally {
    api.restore();
  }
});

test("a long run leaves out the thoughts that no longer fit, and none is refused", async () => {
  // The loop shortens older results above 48,000 characters.
  const files = Array.from({ length: 8 }, (_, i) => ({
    path: `src/part${i}.ts`,
    content: `export const part${i} = [\n${`  "${"a".repeat(60)}",\n`.repeat(150)}];\n`,
  }));
  const steps = files.map(({ path }) => [thinks, reads(path)]);
  const api = anthropic([...steps, [thinks, edits]]);
  try {
    const { result } = await run({ files: [...FILES, ...files] });
    assert(result.ok);
    assert.equal(result.edits.length, 1);
    assert.deepEqual(api.refused, []);
    const thoughts = api.asked.map(({ wire }) => thoughtsIn(wire).length);
    assert(thoughts.at(-1)! < steps.length, "some no longer fit");
    assert(thoughts.at(-1)! > 0, "and those since then do");
  } finally {
    api.restore();
  }
});

test("shortening a conversation voids the thoughts from there on, and only those", () => {
  const long = "x".repeat(2_000);
  const step = (id: string): ChatMessage[] => [
    { role: "assistant", content: "", blocks: [{ type: "thinking", signature: id }] },
    { role: "tool", content: long, tool_call_id: id },
  ];
  const messages = [
    { role: "user" as const, content: "Go" },
    ...step("a"),
    ...step("b"),
    ...step("c"),
  ];
  const signs = (all: ChatMessage[]) => all.flatMap((m) => m.blocks?.map((b) => b.signature) ?? []);
  assert.deepEqual(signs(compactLoopMessages(messages, 10_000)), ["a", "b", "c"]);
  assert.deepEqual(signs(compactLoopMessages(messages, 5_000)), ["a"]);
  assert.deepEqual(signs(messages), ["a", "b", "c"], "the conversation itself is left alone");
});

test("where another model went on for Claude, its thoughts and calls up to there are void", async () => {
  const over = { type: "fallback", from: { model: "a" }, to: { model: "b" } };
  const api = anthropic([
    [
      thinks,
      says("I will "),
      thinks,
      reads("src/tax.ts"),
      over,
      thinks,
      says("look."),
      reads("src/shop.ts"),
    ],
    [says("Now the price."), over, reads("src/price.ts")],
    [thinks, edits],
  ]);
  try {
    const { result, events } = await run();
    assert(result.ok);
    assert.equal(result.edits.length, 1);
    assert.deepEqual(api.refused, []);
    const types = (at: number) =>
      listed(api.asked[2]!.wire.messages.at(at)!.content).map((block) => block.type);
    assert.deepEqual(types(-4), ["text", "fallback", "thinking", "text", "tool_use"]);
    // The mark goes back also where there is no thought: it is part of what later ones are tied to.
    assert.deepEqual(types(-2), ["text", "fallback", "tool_use"]);
    const text = events.map((event) => (event.type === "text" ? event.delta : "")).join("");
    assert.equal(text, "I will look.Now the price.");
  } finally {
    api.restore();
  }
});

test("thoughts that Anthropic turns down never stop a run, and it asks about them once", async (t) => {
  const warned = t.mock.method(console, "warn", () => {});
  const steps = ["src/shop.ts", "src/tax.ts", "src/price.ts"].map((path) => [thinks, reads(path)]);
  // From the third request on, the seals from before are void.
  const api = anthropic([...steps, [thinks, edits]], 2);
  try {
    const { result } = await run();
    assert(result.ok);
    assert.equal(result.edits.length, 1);
    assert.deepEqual(api.refused, ["The block is bound to a different conversation"]);
    assert.deepEqual(
      api.asked.map(({ wire }) => thoughtsIn(wire).length),
      [0, 1, 0, 1],
    );
    assert.equal(warned.mock.callCount(), 1);
  } finally {
    api.restore();
  }
});

test("a server that takes over a job has Claude's thoughts too", async () => {
  const saved = new Map<string, unknown>();
  const api = anthropic([
    [thinks, reads("src/shop.ts")],
    [thinks, reads("src/price.ts")],
    [thinks, edits],
  ]);
  const host = { complete, completeStreaming };
  try {
    const lost = await run(
      {},
      journaledHost(host, {
        saved: new Map(),
        save: async (step, result) => {
          if (saved.size === 2) throw new Error("This server is gone.");
          saved.set(step, structuredClone(result));
        },
      }),
    );
    assert(!lost.result.ok);
    api.asked.pop();
    const { result } = await run({}, journaledHost(host, { saved, save: async () => {} }));
    assert(result.ok);
    assert.deepEqual(api.refused, []);
    assert.equal(api.asked.length, 3, "the two saved steps are not asked again");
    assert.equal(thoughtsIn(api.asked[2]!.wire).length, 2);
  } finally {
    api.restore();
  }
});

test("the bot's chat gives thoughts back too, and asks for its last word without a call", async () => {
  const looks = Array.from({ length: CHAT_LIMITS.steps - 1 }, () => [
    thinks,
    calls("list_open", {}),
  ]);
  const api = anthropic([...looks, [thinks, says("Issue 7 is open.")]]);
  try {
    const out = await runBotChat(
      "acme/shop",
      [{ role: "user", text: "What is open?" }],
      (messages, useTools, tools) => complete(cfg, messages, useTools, undefined, tools),
      { listOpen: async () => "#7 (issue) Prices show cents by @ada" } as BotChatGithub,
    );
    assert.equal(out.reply, "Issue 7 is open.");
    assert.deepEqual(api.refused, []);
    const last = api.asked.at(-1)!.wire;
    assert.equal(thoughtsIn(last).length, looks.length);
    // Claude has to know the tools it called, or Anthropic refuses the request.
    assert.deepEqual(last.tools, api.asked[0]!.wire.tools);
    assert.deepEqual(
      api.asked.map(({ wire }) => wire.tool_choice),
      [...looks.map(() => undefined), { type: "none" }],
    );
  } finally {
    api.restore();
  }
});

test("a reply with more calls than a step runs goes back only as far as those", async () => {
  const many = Array.from({ length: 230 }, () => calls("list_dir", { path: "src" }));
  const api = anthropic([
    [thinks, ...many, thinks, reads("src/shop.ts")],
    [thinks, edits],
  ]);
  try {
    const { result } = await run();
    assert(result.ok, "ok" in result && !result.ok ? result.error : "");
    assert.equal(result.edits.length, 1);
    assert.deepEqual(api.refused, []);
    const [reply, results] = api.asked[1]!.wire.messages.slice(-2);
    assert.equal(reply!.content.length, 201, "a thought and 200 calls");
    assert.equal(results!.content.length, 200);
  } finally {
    api.restore();
  }
});

test("a reply in which Claude said nothing is not sent back empty", async () => {
  const api = anthropic([[says("Here is the plan.")]]);
  try {
    await complete(
      cfg,
      [
        { role: "user", content: "Plan it." },
        { role: "assistant", content: "" },
        { role: "user", content: "Before you finish, call set_plan." },
      ],
      true,
    );
    assert.deepEqual(api.refused, []);
    assert.equal(api.asked[0]!.wire.messages.length, 2);
  } finally {
    api.restore();
  }
});
