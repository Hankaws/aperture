import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_RECENT, parseRecent, recentLabel, withRecent, type Recent } from "./recent-checks.ts";

const check = (n: number, verdict: Recent["verdict"] = "clear"): Recent => ({
  pr: `acme/shop/${n}`,
  title: `Change ${n}`,
  verdict,
  at: `2026-12-11T10:${String(n).padStart(2, "0")}:00Z`,
});

test("a new check goes first, an older check of the same pull request goes, and the list stays short", () => {
  let list: Recent[] = [];
  for (let n = 1; n <= MAX_RECENT + 2; n++) list = withRecent(list, check(n));
  assert.equal(list.length, MAX_RECENT);
  assert.equal(list[0]!.pr, `acme/shop/${MAX_RECENT + 2}`);
  // Checked again, now red: it moves to the top, once.
  list = withRecent(list, check(5, "red"));
  assert.equal(list[0]!.pr, "acme/shop/5");
  assert.equal(list[0]!.verdict, "red");
  assert.equal(list.filter((r) => r.pr === "acme/shop/5").length, 1);
});

test("what comes back from storage is checked, and what does not fit is left out", () => {
  assert.deepEqual(parseRecent("nope"), []);
  assert.deepEqual(
    parseRecent([
      check(1),
      { pr: "javascript:alert(1)", title: "x", verdict: "clear" },
      { pr: "acme/shop/2", title: "x", verdict: "maybe" },
      { pr: "acme/shop/3", title: 7, verdict: "look" },
      check(1, "red"),
      null,
    ]),
    [check(1), { pr: "acme/shop/3", title: "", verdict: "look", at: "" }],
  );
});

test("a check reads as owner/repo#number", () => {
  assert.equal(recentLabel("vercel/next.js/71234"), "vercel/next.js#71234");
});
