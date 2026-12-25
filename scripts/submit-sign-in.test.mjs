import assert from "node:assert/strict";
import test from "node:test";
import { submitSignIn } from "./submit-sign-in.mjs";

function browser(statuses, headers = {}) {
  const base = "https://staging.example";
  const events = [];
  const page = {
    locator: () => ({ getByRole: () => ({ click: () => events.push("click") }) }),
    waitForResponse(match) {
      const status = statuses.shift();
      const reply = (method, path) => ({
        request: () => ({ method: () => method }),
        url: () => base + path,
      });
      const path = "/api/auth/sign-in/email";
      assert(!match(reply("GET", path)));
      assert(!match(reply("POST", "/api/auth/get-session")));
      assert(match(reply("POST", path)));
      return { status: () => status, ok: () => status === 200, headers: () => headers };
    },
  };
  return { events, run: () => submitSignIn(page, base, (ms) => events.push(ms)) };
}

test("only an explicit sign-in rate limit gets one bounded retry", async () => {
  for (const header of ["x-retry-after", "retry-after"]) {
    const attempt = browser([429, 200], { [header]: "3" });
    await attempt.run();
    assert.deepEqual(attempt.events, ["click", 4000, "click"]);
  }
  const busy = browser([429, 429], { "retry-after": "1" });
  await assert.rejects(busy.run(), /HTTP 429/);
  assert.deepEqual(busy.events, ["click", 2000, "click"]);
});

test("no retry for success, bad credentials, server errors or invalid delays", async () => {
  const ok = browser([200]);
  await ok.run();
  assert.deepEqual(ok.events, ["click"]);
  for (const code of [401, 500]) {
    const failed = browser([code]);
    await assert.rejects(failed.run(), new RegExp("HTTP " + code));
    assert.deepEqual(failed.events, ["click"]);
  }
  for (const value of [undefined, "0", "-1", "61", "later"]) {
    const failed = browser([429], { "x-retry-after": value });
    await assert.rejects(failed.run(), /Invalid sign-in retry time/);
    assert.deepEqual(failed.events, ["click"]);
  }
});
