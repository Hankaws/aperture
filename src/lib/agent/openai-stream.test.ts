import assert from "node:assert/strict";
import { test } from "node:test";
import { iterateSseData, readOpenAiStream } from "./openai-stream.ts";
import { ProviderFailure } from "./provider-failure.ts";

const grok = { who: "xAI Grok", marksEnd: true };
const server = { who: "the endpoint", marksEnd: false };

const sse = (...chunks: unknown[]) =>
  new Response(
    chunks
      .map((chunk) => `data: ${typeof chunk === "string" ? chunk : JSON.stringify(chunk)}\n\n`)
      .join(""),
  );
const text = (content: string) => ({ choices: [{ delta: { content } }] });
const ends = (finish_reason: string) => ({ choices: [{ delta: {}, finish_reason }] });
const call = (part: Record<string, unknown>) => ({ choices: [{ delta: { tool_calls: [part] } }] });

async function read(res: Response, from = grok) {
  const said: string[] = [];
  const reply = await readOpenAiStream(res, (delta) => said.push(delta), from);
  return { ...reply, said };
}
const fails = (res: Response, kind: string, message: RegExp, from = grok) =>
  assert.rejects(read(res, from), (error: unknown) => {
    assert(error instanceof ProviderFailure);
    assert.equal(error.kind, kind);
    assert.match(error.message, message);
    return true;
  });

test("a reply is whole once it says why it ended, or that it is done", async () => {
  assert.equal((await read(sse(text("Hel"), text("lo"), ends("stop")))).content, "Hello");
  assert.equal((await read(sse(text("Hello"), "[DONE]"))).content, "Hello");
  // Empty, but on purpose.
  assert.equal((await read(sse(ends("stop"), "[DONE]"))).content, "");
});

test("a reply without its end is not taken for a whole one", async () => {
  const lost = /The connection to xAI Grok was lost before its reply was finished\. It may still/;
  await fails(sse(text("Hel")), "broken", lost);
  await fails(sse(), "broken", lost);
  await fails(sse(ends("error"), "[DONE]"), "broken", lost);
});

test("a server that never marks the end is believed when its reply is whole", async () => {
  assert.equal((await read(sse(text("Hello")), server)).content, "Hello");
  const whole = call({ index: 0, id: "c1", function: { name: "grep", arguments: '{"q":"x"}' } });
  assert.equal((await read(sse(whole), server)).tool_calls?.length, 1);
  const half = call({ index: 0, id: "c1", function: { name: "grep", arguments: '{"q":' } });
  await fails(sse(half), "broken", /The connection to the endpoint was lost/, server);
  await fails(sse(text("Hel"), '{"choices":[{"del'), "broken", /was lost/, server);
  await fails(sse(), "broken", /was lost/, server);
});

test("an error in the stream is an error, not the end of the reply", async () => {
  const error = { error: { code: 503, message: "No capacity" } };
  await fails(sse(error), "busy", /^xAI Grok refused the request \(503\): No capacity\.$/);
  await fails(sse(text("Hel"), error, "[DONE]"), "broken", /^xAI Grok stopped partway: No capac/);
});

test("a filtered reply says so, and one at the length limit is marked", async () => {
  await fails(sse(text("He"), ends("content_filter")), "declined", /content filter of xAI Grok/);
  assert.equal((await read(sse(text("Hello and"), ends("length")))).cut, true);
  assert.equal((await read(sse(text("Hello"), ends("stop")))).cut, undefined);
});

test("Gemini's calls: no index, and a signature it wants back", async () => {
  const signature = { google: { thought_signature: "abc" } };
  const { tool_calls } = await read(
    sse(
      call({
        id: "one",
        function: { name: "grep", arguments: '{"q":"x"}' },
        extra_content: signature,
      }),
      call({ id: "two", function: { name: "read_file", arguments: '{"path":' } }),
      call({ function: { arguments: '"a.ts"}' } }),
      ends("tool_calls"),
    ),
  );
  assert.deepEqual(tool_calls, [
    {
      id: "one",
      type: "function",
      function: { name: "grep", arguments: '{"q":"x"}' },
      extra_content: signature,
    },
    { id: "two", type: "function", function: { name: "read_file", arguments: '{"path":"a.ts"}' } },
  ]);
});

test("OpenRouter's last chunk says what the reply cost, and who wrote it", async () => {
  const usage = { prompt_tokens: 100, completion_tokens: 20, cost: 0.002 };
  const chunks = [text("Hello"), { ...ends("stop"), model: "vendor/large", usage }, "[DONE]"];
  const told: unknown[] = [];
  const openRouter = { ...server, openRouter: true };
  const reply = await readOpenAiStream(
    sse(...chunks),
    () => {},
    openRouter,
    (used) => told.push(used),
  );
  assert.deepEqual(reply.usage, { input: 100, output: 20, usd: 0.002, model: "vendor/large" });
  assert.deepEqual(told, [reply.usage]);
  // Any other server may mean credits, cents or yen, and its name for the model is its own.
  assert.deepEqual((await read(sse(...chunks), server)).usage, { input: 100, output: 20 });
});

/** What the reader makes of `text` when it comes in pieces of `size` bytes. */
async function readInPieces(text: string, size: number): Promise<string[]> {
  const bytes = new TextEncoder().encode(text);
  let at = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(at, at + size));
      at += size;
    },
  });
  const out: string[] = [];
  for await (const data of iterateSseData(new Response(body))) out.push(data);
  return out;
}

test("a stream says the same, whatever pieces it comes in", async () => {
  const text =
    'event: x\r\ndata: {"a":"é😀"}\r\n\r\ndata:{"b":1}\n: note\ndata: [DONE]\n\ndata: {"end":true}';
  for (const size of [1, 2, 3, 5, 8, 1_000])
    assert.deepEqual(
      await readInPieces(text, size),
      ['{"a":"é😀"}', '{"b":1}', "[DONE]", '{"end":true}'],
      `in pieces of ${size}`,
    );
});

test("one long line in very many pieces is read quickly", async () => {
  const long = "x".repeat(2_000_000);
  const started = performance.now();
  assert.deepEqual(await readInPieces(`data: ${long}\n`, 40), [long]);
  const took = performance.now() - started;
  assert.ok(took < 3_000, `took ${Math.round(took)} ms`);
});
