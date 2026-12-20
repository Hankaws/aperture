import assert from "node:assert/strict";
import test from "node:test";
import { explainModel, explainSlow, explainTls } from "./link-check.ts";

test("a failed handshake says why and what to change", () => {
  const expired = new Error("fetch failed", {
    cause: Object.assign(new Error("expired"), { code: "CERT_HAS_EXPIRED" }),
  });
  assert.match(explainTls(expired) ?? "", /certificate has expired/);
  assert.match(explainTls(expired) ?? "", /new address/);
  assert.match(explainTls(new Error("TLS handshake error")) ?? "", /handshake failed/);
  assert.equal(explainTls(new Error("openai refused the request (429).")), null);
});

test("a retired model points at the list, and a slow answer is not a certificate", () => {
  assert.match(
    explainModel(new Error("openai refused the request (404): model not found")) ?? "",
    /pick one they offer now/,
  );
  assert.equal(explainModel(new Error("openai refused the request (429).")), null);
  assert.equal(explainSlow(1200), null);
  assert.match(explainSlow(12_600) ?? "", /13 s/);
  assert.match(explainSlow(12_600) ?? "", /not the certificate/);
});
