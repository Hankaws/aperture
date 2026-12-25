import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readBytes, readCapped, readText } from "./read-capped.ts";

const post = (body: BodyInit, headers: Record<string, string> = {}) =>
  new Request("https://example.test/api/mcp", {
    method: "POST",
    body,
    headers,
    duplex: "half",
  } as RequestInit);

test("a body within the cap reads whole, multi-byte text included", async () => {
  assert.equal(await readCapped(post('{"a":"héllo ✓"}'), 100), '{"a":"héllo ✓"}');
  assert.equal(await readCapped(post(""), 10), "");
});

test("a declared size over the cap is refused before anything is read", async () => {
  let pulled = false;
  // highWaterMark 0: the stream asks for data only when it is read.
  const body = new ReadableStream(
    {
      pull() {
        pulled = true;
      },
    },
    { highWaterMark: 0 },
  );
  assert.equal(await readCapped(post(body, { "content-length": "1000" }), 10), null);
  assert.equal(pulled, false);
});

test("a stream that runs past the cap stops there, whatever it declared", async () => {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      sent += 1;
      controller.enqueue(new Uint8Array(1024));
      if (sent > 1000) controller.close();
    },
  });
  assert.equal(await readCapped(post(body), 4096), null);
  // It stopped after the cap, not after the 1 MB the stream would have sent.
  assert.ok(sent < 20, `pulled ${sent} chunks`);
});

test("each part is handed over as it comes, with no character cut in two", async () => {
  const bytes = new TextEncoder().encode("a✓b");
  const parts: string[] = [];
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.slice(0, 2));
      controller.enqueue(bytes.slice(2));
      controller.close();
    },
  });
  assert.equal(await readCapped(post(body), 100, (part) => parts.push(part)), "a✓b");
  assert.deepEqual(parts, ["a", "✓b"]);
});

test("a body that is not text comes byte for byte, up to the cap", async () => {
  const bytes = Uint8Array.from({ length: 300 }, (_, i) => i);
  assert.deepEqual(await readBytes(post(bytes), 300), bytes);
  assert.equal(await readBytes(post(bytes), 299), null);
  assert.deepEqual(await readBytes(post(""), 10), new Uint8Array());
});

test("a limit in characters lets every body within it through, and stops far past it", async () => {
  const checks = "✓".repeat(100);
  assert.equal(await readText(post(checks), 100), checks);
  assert.equal(await readText(post(checks), 99), null);
  assert.equal(await readText(post("a".repeat(100)), 99), null);
  assert.equal(await readText(post("a".repeat(500)), 100), null);
});

test("no route takes in a whole body before it looks at the size", () => {
  const routes = join(import.meta.dirname, "../../routes");
  const files = readdirSync(routes, { recursive: true, encoding: "utf8" });
  const whole = files.filter(
    (file) =>
      /\.tsx?$/.test(file) &&
      /\brequest\s*\.\s*(text|json|formData|arrayBuffer|blob|bytes)\s*\(/.test(
        readFileSync(join(routes, file), "utf8"),
      ),
  );
  assert.deepEqual(whole, []);
});
