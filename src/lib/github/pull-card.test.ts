import assert from "node:assert/strict";
import { test } from "node:test";
import { pullDiffstat, splitPullMentions } from "./pull-link.ts";

test("a pasted pull request link is split out, and a fenced one stays text", () => {
  const parts = splitPullMentions(
    "See https://github.com/acme/shop/pull/12/files?w=1 for it.\n```\nhttps://github.com/acme/shop/pull/99\n```\nDone.",
  );
  assert.deepEqual(
    parts.map((part) => (typeof part === "string" ? part : part.number)),
    ["See ", 12, " for it.\n```\nhttps://github.com/acme/shop/pull/99\n```\nDone."],
  );
  assert.deepEqual(splitPullMentions("Just #12."), ["Just #12."]);
});

test("the page's line counts are read", () => {
  assert.deepEqual(pullDiffstat(`{"additions":14,"deletions":3}`), { additions: 14, deletions: 3 });
  assert.deepEqual(pullDiffstat("1,024 additions and 8 deletions"), {
    additions: 1024,
    deletions: 8,
  });
  assert.equal(pullDiffstat("<title>No counts</title>"), null);
});
