import assert from "node:assert/strict";
import { test } from "node:test";
import { loadAgain } from "./load-again.ts";

test("a part that comes on the second try is used", async () => {
  let asked = 0;
  const load = async () => {
    asked += 1;
    if (asked === 1) throw new TypeError("Failed to fetch dynamically imported module: /a.js");
    return "part";
  };
  assert.equal(await loadAgain(load, undefined, [1, 1]), "part");
  assert.equal(asked, 2);
});

test("one that stays away is given up, not waited for", async () => {
  let asked = 0;
  const load = async () => {
    asked += 1;
    return null;
  };
  assert.equal(await loadAgain(load, undefined, [1, 1]), null);
  assert.equal(asked, 3);
});

test("nothing is asked for once the change it was for is gone", async () => {
  const gone = new AbortController();
  let asked = 0;
  const load = async () => {
    asked += 1;
    gone.abort();
    return null;
  };
  await assert.rejects(loadAgain(load, gone.signal, [1, 1]), { name: "AbortError" });
  assert.equal(asked, 1);
});
