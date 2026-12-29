import assert from "node:assert/strict";
import test from "node:test";
import { fetchAnswer, withoutEmptyError } from "./server-answer.ts";

const UNDEFINED = { t: 2, s: 1 };
const written = (parts: Record<string, unknown>) => ({
  t: 10,
  i: 0,
  p: { k: Object.keys(parts), v: Object.values(parts) },
  o: 0,
});
const saved = { t: 1, s: "saved" };
const context = { t: 11, i: 2, p: { k: [], v: [] }, o: 0 };

test("an answer from before loses the error it does not have", () => {
  assert.deepEqual(
    withoutEmptyError(written({ result: saved, error: UNDEFINED, context })),
    written({ result: saved, context }),
  );
});

test("everything else stays as it came", () => {
  const failed = { t: 25, i: 1, s: { message: { t: 1, s: "Unauthorized" } } };
  for (const answer of [
    // An older version's failure, and the two kinds of answer there are since.
    written({ result: UNDEFINED, error: failed, context }),
    written({ error: UNDEFINED }),
    written({ result: saved, context }),
    { isNotFound: true },
    { p: { k: ["result", "error"] } },
    [1],
    "text",
    null,
  ]) {
    const before = structuredClone(answer);
    assert.deepEqual(withoutEmptyError(answer), before);
  }
});

test("a server function's answer is read that way, and the rest of it is not touched", async (t) => {
  const sent: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (...args: unknown[]) => {
    sent.push(args);
    return Response.json(written({ result: saved, error: UNDEFINED, context }), {
      headers: { "x-tss-serialized": "true" },
    });
  });
  const init = { method: "POST", body: "{}" };
  const response = await fetchAnswer("/_serverFn/abc", init);
  assert.deepEqual(sent, [["/_serverFn/abc", init]]);
  assert.equal(response.headers.get("x-tss-serialized"), "true");
  assert.deepEqual(await response.json(), written({ result: saved, context }));
});
