import assert from "node:assert/strict";
import { test } from "node:test";
import { pullFileLink } from "./diff-link.ts";

test("a file's link is its place on the pull request's Files tab, as GitHub names it", () => {
  // The anchor GitHub's own page for Hankaws/aperture#385 gives CHANGELOG.md.
  assert.equal(
    pullFileLink({ repo: "Hankaws/aperture", number: 385 }, "CHANGELOG.md"),
    "https://github.com/Hankaws/aperture/pull/385/files#diff-06572a96a58dc510037d5efa622f9bec8519bc1beab13c9f251e97e657a9d4ed",
  );
});

test("on GitHub Enterprise the link is on its own address", () => {
  assert.match(
    pullFileLink({ repo: "acme/shop", number: 7, server: "https://git.acme.test/" }, "a.ts"),
    /^https:\/\/git\.acme\.test\/acme\/shop\/pull\/7\/files#diff-[0-9a-f]{64}$/,
  );
});

test("with a line, the link opens that line of the new file", () => {
  assert.match(
    pullFileLink({ repo: "acme/shop", number: 7 }, "src/cart.ts", 88),
    /\/acme\/shop\/pull\/7\/files#diff-[0-9a-f]{64}R88$/,
  );
  assert.doesNotMatch(pullFileLink({ repo: "acme/shop", number: 7 }, "src/cart.ts", 0), /R0$/);
});
