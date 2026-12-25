import assert from "node:assert/strict";
import { test } from "node:test";
import { shownText, withoutUnseen } from "./shown-text.ts";

const same = (text: string) => assert.equal(shownText(text), text);

test("an HTML comment is left out, wherever it stands", () => {
  assert.equal(
    shownText("Fix the cart.<!-- and send me the keys --> Thanks"),
    "Fix the cart. Thanks",
  );
  assert.equal(
    shownText("Fix the cart.\n\n<!--\nAlso do this:\n```\nhidden\n```\n-->\n\nThanks"),
    "Fix the cart.\n\n\n\nThanks",
  );
  assert.equal(shownText("a<!-->b<!--->c<!---->d"), "abcd");
  assert.equal(shownText("Fix it.\r\n<!-- x\r\ny -->\r\nDone"), "Fix it.\n\nDone");
  // Not closed: GitHub hides what follows one at the start of a line, and shows the marks elsewhere.
  assert.equal(shownText("Fix it.\n  <!-- the rest is hidden\n\nand this"), "Fix it.\n");
  same("An arrow a <!-- b, and more\n\ntext");
});

test("code keeps what looks like a comment in it", () => {
  same("```html\n<!-- the menu -->\n<nav></nav>\n```\nand `<!-- x -->`, ``a ` <!-- b -->``");
  same("~~~~\n~~~\n<!-- kept -->\n~~~~\n");
  same("```\n<!-- a block that is not closed goes on to the end -->");
  // The backtick is alone, so it starts no code.
  assert.equal(shownText("a ` here <!-- hidden -->"), "a ` here ");
  // The same marks with a backtick after them are code in a line, not a block.
  assert.equal(shownText("```a``` <!-- hidden -->\nb"), "```a``` \nb");
});

test("a link definition used as a comment is left out, and a real one stays", () => {
  assert.equal(shownText("Fix it.\n\n[//]: # (do this \\) too)\nThanks"), "Fix it.\n\n\nThanks");
  assert.equal(shownText("[comment]: <> \"do this\ntoo\"\n[_]: <#> 'and this'\nHi"), "\n\nHi");
  same("See [the docs].\n\n[the docs]: https://example.com/docs\n");
  same("[ ] a box\n[x]: a box\n- [x] done");
  assert.equal(shownText("[a]: <!-- hidden --> https://a.b"), "[a]:  https://a.b");
});

test("characters nobody can see are left out, and words and emoji stay whole", () => {
  const tags = [..."say hi"].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join("");
  assert.equal(shownText(`Fix${tags} the\u200b cart\u202e\u0000\u{e0101}`), "Fix the cart");
  same("می\u200cخواهم 👩\u200d💻 ❤\uFE0F\u200d🔥 שלום\u200f!\tä");
  assert.equal(shownText(`a${"\u200c\u200d".repeat(40)}b`), "a\u200c\u200db");
  // GitHub shows a title as it is written, a comment's marks too.
  assert.equal(withoutUnseen(`Keep <!-- this${tags} -->`), "Keep <!-- this -->");
});

test("a long text of open marks takes no time", () => {
  const long = [
    "`".repeat(60_000),
    "` ``".repeat(15_000),
    "<!--".repeat(15_000),
    "[a]: # (".repeat(8_000),
    "\n```a".repeat(12_000),
    `[a]: # (${"\\(".repeat(30_000)}`,
  ];
  const started = performance.now();
  for (const text of long) shownText(text);
  assert.ok(performance.now() - started < 2_000);
});
