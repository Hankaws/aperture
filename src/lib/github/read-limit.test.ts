import assert from "node:assert/strict";
import { test } from "node:test";
import { limitedResult } from "./read-limit.ts";

test("a shared limit used up offers connecting an account; the visitor's own does not", () => {
  const none = limitedResult("none");
  assert.equal(none.connect, true);
  assert.match(none.error, /without a token is used up/);
  const site = limitedResult("site");
  assert.equal(site.connect, true);
  assert.match(site.error, /this site reads GitHub with/);
  const account = limitedResult("account");
  assert.equal(account.connect, undefined);
  assert.match(account.error, /your GitHub account's hourly limit is used up/);
  for (const result of [none, site, account]) {
    assert.equal(result.ok, false);
    assert.match(result.error, /Try again within the hour\.$/);
  }
});
