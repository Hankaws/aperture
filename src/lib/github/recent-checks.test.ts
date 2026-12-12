import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ago,
  MAX_RECENT,
  parseRecent,
  recentLabel,
  sinceLast,
  withRecent,
  type Recent,
} from "./recent-checks.ts";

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

test("the headline is kept when it comes back from storage, and only as text", () => {
  assert.deepEqual(
    parseRecent([
      { ...check(1, "red"), said: "2 red, 1 to look at" },
      { ...check(2), said: 4 },
    ]),
    [{ ...check(1, "red"), said: "2 red, 1 to look at" }, check(2)],
  );
});

const NOW = Date.parse("2026-12-11T13:00:00Z");
const before = (verdict: Recent["verdict"], said?: string, title = "Fix the cart"): Recent => ({
  pr: "acme/shop/12",
  title,
  verdict,
  ...(said ? { said } : {}),
  at: "2026-12-11T10:00:00Z",
});

test("a pull request not checked before says nothing", () => {
  assert.equal(sinceLast(undefined, { verdict: "red", said: "1 red", title: "x" }, NOW), null);
});

test("was red, now nothing red reads as better, with when", () => {
  assert.deepEqual(
    sinceLast(
      before("red", "2 red"),
      { verdict: "clear", said: "Nothing red", title: "Fix the cart" },
      NOW,
    ),
    {
      tone: "better",
      text: "Since your last check 3 hours ago: was 2 red, now nothing red.",
      shared: "Was 2 red 3 hours ago, now nothing red.",
    },
  );
});

test("going from nothing red to red reads as worse", () => {
  const out = sinceLast(
    before("clear", "Nothing red"),
    { verdict: "red", said: "1 red", title: "Fix the cart" },
    NOW,
  );
  assert.equal(out?.tone, "worse");
  assert.equal(out?.text, "Since your last check 3 hours ago: was nothing red, now 1 red.");
});

test("the same verdict with fewer reds is better, with more is worse", () => {
  const now = (said: string) => ({ verdict: "red" as const, said, title: "Fix the cart" });
  assert.equal(sinceLast(before("red", "3 red"), now("1 red"), NOW)?.tone, "better");
  assert.equal(sinceLast(before("red", "1 red"), now("1 red, 2 to look at"), NOW)?.tone, "worse");
});

test("the same result says so, and a new title is mentioned", () => {
  assert.deepEqual(
    sinceLast(
      before("look", "Nothing red, 1 to look at"),
      { verdict: "look", said: "Nothing red, 1 to look at", title: "Fix the cart" },
      NOW,
    ),
    {
      tone: "same",
      text: "Same as your last check 3 hours ago: nothing red, 1 to look at.",
      shared: "Same as 3 hours ago: nothing red, 1 to look at.",
    },
  );
  assert.equal(
    sinceLast(
      before("clear"),
      { verdict: "clear", said: "Nothing red", title: "Fix the cart, again" },
      NOW,
    )?.text,
    "Same as your last check 3 hours ago: nothing red. It has a new title too.",
  );
});

test("a check kept before headlines were kept compares on the verdict", () => {
  assert.deepEqual(
    sinceLast(
      before("red"),
      { verdict: "look", said: "Nothing red, 2 to look at", title: "Fix the cart" },
      NOW,
    ),
    {
      tone: "better",
      text: "Since your last check 3 hours ago: was something red, now nothing red, 2 to look at.",
      shared: "Was something red 3 hours ago, now nothing red, 2 to look at.",
    },
  );
});

test("when it was checked reads in words, and an unreadable time is left out", () => {
  assert.equal(ago("2026-12-11T12:59:40Z", NOW), "just now");
  assert.equal(ago("2026-12-11T12:59:00Z", NOW), "a minute ago");
  assert.equal(ago("2026-12-11T12:15:00Z", NOW), "45 minutes ago");
  assert.equal(ago("2026-12-11T12:00:00Z", NOW), "an hour ago");
  assert.equal(ago("2026-12-10T12:00:00Z", NOW), "yesterday");
  assert.equal(ago("2026-12-01T12:00:00Z", NOW), "10 days ago");
  assert.equal(ago("", NOW), "");
  assert.equal(
    sinceLast(
      { ...before("red", "1 red"), at: "" },
      { verdict: "clear", said: "Nothing red", title: "Fix the cart" },
      NOW,
    )?.text,
    "Since your last check: was 1 red, now nothing red.",
  );
  assert.equal(
    sinceLast(
      { ...before("red", "1 red"), at: "" },
      { verdict: "clear", said: "Nothing red", title: "Fix the cart" },
      NOW,
    )?.shared,
    "Was 1 red, now nothing red.",
  );
  assert.equal(
    sinceLast(
      { ...before("red", "1 red"), at: "" },
      { verdict: "red", said: "1 red", title: "x" },
      NOW,
    )?.shared,
    "Same as the last check: 1 red.",
  );
});
