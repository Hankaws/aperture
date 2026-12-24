import assert from "node:assert/strict";
import { test } from "node:test";
import { iterateSseData } from "./openai-stream.ts";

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
      ['{"a":"é😀"}', '{"b":1}', '{"end":true}'],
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
