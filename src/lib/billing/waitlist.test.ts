import assert from "node:assert/strict";
import { test } from "node:test";
import { readWaitlistEmail, saveWaitlistEmail, waitlistEmailOk, type WaitlistStore } from "./waitlist.ts";

function memory(): WaitlistStore & { raw: Map<string, string> } {
  const raw = new Map<string, string>();
  return {
    raw,
    getItem: (key) => raw.get(key) ?? null,
    setItem: (key, value) => {
      raw.set(key, value);
    },
  };
}

test("an email is an address, and nothing else", () => {
  assert.equal(waitlistEmailOk("ada@example.com"), true);
  assert.equal(waitlistEmailOk("  ada@example.com  "), true);
  assert.equal(waitlistEmailOk("not an email"), false);
  assert.equal(waitlistEmailOk(""), false);
});

test("a saved email stays on that plan and does not leak to the other", () => {
  const store = memory();
  assert.equal(readWaitlistEmail("pro", store), null);
  assert.equal(saveWaitlistEmail("pro", " ada@example.com ", store), "ada@example.com");
  assert.equal(readWaitlistEmail("pro", store), "ada@example.com");
  assert.equal(readWaitlistEmail("team", store), null);
  assert.throws(() => saveWaitlistEmail("team", "nope", store), /Enter an email address/);
});

test("a broken saved value reads as nothing", () => {
  const store = memory();
  store.setItem("aperture-plan-waitlist", "{");
  assert.equal(readWaitlistEmail("pro", store), null);
});
