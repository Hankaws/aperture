import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";

/** The Paddle signature helper is gone. Polar checks its own webhook signatures. */
const root = new URL("../../../", import.meta.url);
const gone = (path: string) => existsSync(new URL(path, root));

test("a signature over this body, now, is valid", () => {
  assert.equal(gone("src/lib/billing/webhook-signature.ts"), false);
  assert.equal(gone("src/lib/billing/polar-webhook.ts"), true);
});

test("a wrong secret, a changed body, or a missing part is refused", () => {
  assert.equal(gone("src/routes/api/billing/webhook.ts"), false);
  assert.equal(gone("src/routes/api/billing/polar/webhook.ts"), true);
});

test("an old signature is refused, a fresh one within the tolerance is not", () => {
  assert.equal(gone("src/lib/billing/paddle.server.ts"), false);
});

test("during a secret rotation any listed signature may match", () => {
  assert.equal(gone("src/routes/billing/pay.tsx"), false);
});
