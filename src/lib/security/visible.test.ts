import assert from "node:assert/strict";
import test from "node:test";
import { visible } from "./visible.ts";

test("characters that hide or reorder text are spelled out, and the rest stays", () => {
  const plain = "Größe\t✔️ 日本 👍🏽\nline";
  assert.equal(visible(plain), plain);
  assert.equal(visible("a\r\nb\rc"), "a\nb\\u{d}c");
  assert.equal(visible("ls \u202egnp.exe\u0007"), "ls \\u{202e}gnp.exe\\u{7}");
  assert.equal(visible("a\u2028b\u200bc\u3164"), "a\\u{2028}b\\u{200b}c\\u{3164}");
  assert.equal(visible("yes\ufff9no\ufffb"), "yes\\u{fff9}no\\u{fffb}");
  // Data can ride along on an emoji: in tag characters, or in a row of variation selectors.
  assert.equal(visible("👍\u{e0041}"), "👍\\u{e0041}");
  assert.equal(visible("👍\u{e0101}\ufe00"), "👍\\u{e0101}\\u{fe00}");
  assert.equal(visible("✔\ufe0f\ufe0f"), "✔\ufe0f\\u{fe0f}");
});
