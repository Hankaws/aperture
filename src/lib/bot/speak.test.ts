import assert from "node:assert/strict";
import { test } from "node:test";
import { speakable } from "./speak.ts";

test("a reply is read as words, without its code or links", () => {
  assert.equal(
    speakable(
      "See [the pull](https://github.com/acme/shop/pull/12).\n\n```ts\nconst n = 1;\n```\nDone.",
    ),
    "See the pull. a code block Done.",
  );
  assert.equal(speakable("   "), "");
});
