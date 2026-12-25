import assert from "node:assert/strict";
import test from "node:test";
import { newPass, passHolds } from "./pass.ts";

process.env.BETTER_AUTH_SECRET = "a-secret-only-for-this-test-0123456789";
const NOW = Date.parse("2026-12-25T10:00:00Z");
const HOUR = 3_600_000;

test("a pass holds for two hours, on the site that gave it out", () => {
  const bearer = `Bearer ${newPass(NOW)}`;
  assert.equal(passHolds(bearer, NOW + 1.9 * HOUR), true);
  assert.equal(passHolds(bearer, NOW + 2.1 * HOUR), false);

  const here = process.env.BETTER_AUTH_SECRET;
  process.env.BETTER_AUTH_SECRET = "another-site-has-another-secret-01234567";
  assert.equal(passHolds(bearer, NOW), false);
  process.env.BETTER_AUTH_SECRET = here;
  assert.equal(passHolds(bearer, NOW), true);
});

test("nothing else is a pass", () => {
  const pass = newPass(NOW);
  const [until, signed] = pass.split(".") as [string, string];
  const later = String(Number(until) + HOUR);
  const other = signed.startsWith("A") ? "B" : "A";
  for (const bearer of [
    null,
    "",
    "Bearer ",
    pass,
    `Basic ${pass}`,
    `Bearer ${later}.${signed}`,
    `Bearer ${until}.${other}${signed.slice(1)}`,
    `Bearer ${until}.${signed.slice(1)}`,
    `Bearer ${until}.`,
    `Bearer ${pass} `,
  ])
    assert.equal(passHolds(bearer, NOW), false, String(bearer));
});
