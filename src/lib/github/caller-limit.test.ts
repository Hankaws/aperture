import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { addressLimitId, callerLimitId } from "./public-pull.server.ts";

const key = Buffer.alloc(32, 7);

test("a signed-out visitor's rate-limit id does not contain the address", () => {
  const id = addressLimitId("203.0.113.9", key);
  assert.match(id, /^ip:[0-9a-f]{32}$/);
  assert.ok(!id.includes("203.0.113.9"));
  assert.equal(id, addressLimitId("203.0.113.9", key), "the same address counts under the same id");
  assert.notEqual(id, addressLimitId("203.0.113.10", key), "another address counts apart");
  assert.notEqual(
    id,
    addressLimitId("203.0.113.9", Buffer.alloc(32, 8)),
    "another key gives another id",
  );
});

test("the id used for a request is a keyed hash, not the address", () => {
  assert.match(callerLimitId(), /^ip:[0-9a-f]{32}$/);
});

test("public pull request checks and cards limit signed-out visitors by the hashed id", () => {
  for (const file of ["./public-pull.ts", "./pull-card.api.ts"]) {
    const text = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.match(text, /callerLimitId\(\)/, file);
    assert.doesNotMatch(text, /callerAddress|ip:\$\{/, file);
  }
});
