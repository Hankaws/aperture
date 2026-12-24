import assert from "node:assert/strict";
import { test } from "node:test";
import { stretch } from "../security/time-limit.ts";
import { jsParserFor, parseScript } from "./lezer.ts";

test("a file is parsed as its extension says, and its tree kept for whoever asks next", () => {
  const text = "const a = <string>b;\n";
  for (const path of ["a.ts", "a.tsx", "a.js", "a.jsx"]) {
    const { tree, whole } = parseScript(path, text);
    assert.equal(whole, true);
    assert.equal(tree.toString(), jsParserFor(path).parse(text).toString(), path);
    assert.equal(parseScript(`src/${path}`, text).tree, tree);
  }
  assert.notEqual(parseScript("a.ts", text).tree, parseScript("a.tsx", text).tree);
});

test("out of time, the tree ends where the parser was, and nobody else gets it", () => {
  const text = "export const total = [1, 2, 3].map((n) => n * 2);\n".repeat(2_000);
  const { tree, whole } = parseScript("a.ts", text, stretch(0));
  assert.equal(whole, false);
  assert.ok(tree.length < text.length, `${tree.length} of ${text.length}`);
  assert.equal(tree.topNode.firstChild?.name, "ExportDeclaration");
  const again = parseScript("a.ts", text);
  assert.equal(again.whole, true);
  assert.equal(again.tree.length, text.length);
});
