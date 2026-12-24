import assert from "node:assert/strict";
import { test } from "node:test";
import type ts from "typescript";
import { stretch } from "../security/time-limit.ts";
import { askTs, isSound, tsParseIssues } from "./ts-parse.ts";
import { serverTs } from "./typescript.server.ts";

/** Stops `t` in a comment's type, which is where it does not find back from. */
function stopInComment(t: typeof ts): void {
  const text = `/** @type {${"Task | ".repeat(200_000)}null} */\nlet task;\n`;
  for (let ms = 20; ms < 1_000 && isSound(t); ms *= 2)
    askTs(t, stretch(ms), () => tsParseIssues(t, "a.js", text));
}

test("the server has one TypeScript, until that was stopped and did not get over it", async () => {
  const first = await serverTs();
  assert.equal(await serverTs(), first);
  stopInComment(first);
  assert.equal(isSound(first), false);
  assert.equal(
    askTs(first, stretch(5_000), () => "an answer"),
    null,
    "nothing it says is believed",
  );

  const second = await serverTs();
  assert.notEqual(second, first);
  assert.equal(second.version, first.version);
  assert.equal(await serverTs(), second);
  assert.deepEqual(
    askTs(second, stretch(5_000), () => tsParseIssues(second, "a.ts", "const a = (1\n* 2);\n")),
    { value: [] },
  );
});
