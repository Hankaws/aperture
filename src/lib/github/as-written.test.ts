import assert from "node:assert/strict";
import { test } from "node:test";
import { asCell, asWritten } from "./as-written.ts";

test("types keep their angle brackets, and files their underscores", () => {
  assert.equal(
    asWritten("Type 'Promise<string>' is not assignable to type 'Map<string, Foo[]>'."),
    "Type 'Promise&lt;string&gt;' is not assignable to type 'Map&lt;string, Foo\\[\\]&gt;'.",
  );
  assert.equal(
    asWritten("src/__tests__/cart.ts: 2 * 3 * 4"),
    "src/\\_\\_tests\\_\\_/cart.ts: 2 \\* 3 \\* 4",
  );
  assert.equal(asWritten("a && b, &amp; stays"), "a &amp;&amp; b, &amp;amp; stays");
  // An opened comment cannot hide what follows it.
  assert.equal(asWritten("<!-- a ~~y~~ [z](w)"), "&lt;!-- a \\~\\~y\\~\\~ \\[z\\](w)");
});

test("a name or a number that GitHub would link stands in code", () => {
  assert.equal(
    asWritten("Unused '@ts-expect-error' directive."),
    "Unused '`@ts-expect-error`' directive.",
  );
  assert.equal(asWritten("imports @acme/my_ui.js, @alice."), "imports `@acme/my_ui.js`, `@alice`.");
  assert.equal(asWritten("Type '\"#333\"' in (#12)"), "Type '\"`#333`\"' in (`#12`)");
  // Not links: an address, a path, a private field, a color's letters, a lone sign.
  for (const text of ["ada@example.com", "src/@types/node.d.ts", "#count", "#ff0000x", "an @ #"])
    assert.equal(asWritten(text), text);
});

test("what is in backticks stays code, and a lone backtick is one", () => {
  assert.equal(
    asWritten("Expected `,` but found `<T>` in `@acme/ui`"),
    "Expected `,` but found `<T>` in `@acme/ui`",
  );
  assert.equal(asWritten("a ` b"), "a \\` b");
  // Two that touch would be read as one, from the first backtick to the last.
  assert.equal(asWritten("`a``b`"), "\\`a\\`\\`b\\`");
  assert.equal(asWritten("`a`@alice"), "\\`a\\``@alice`");
  assert.equal(asWritten("` @alice"), "\\` `@alice`");
});

test("an address stays whole", () => {
  const see = "see https://x.test/a_b?q=*&to=@alice#12.";
  assert.equal(asWritten(see), see);
  assert.equal(asWritten("<https://x.test/a_b>"), "&lt;https://x.test/a_b&gt;");
});

test("a cell is one line, and a pipe does not end it, in code neither", () => {
  assert.equal(asCell(" a | b\n  c_d "), "a \\| b c\\_d");
  assert.equal(asCell("`a | b` \\| c"), "`a \\| b` \\\\\\| c");
});
