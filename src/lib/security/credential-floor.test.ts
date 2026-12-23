import assert from "node:assert/strict";
import { test } from "node:test";
import { isRuntimeDatabaseUnavailable } from "../runtime-database.ts";
import { CREDENTIAL_FLOOR_ENV, operatorCredentialFloor } from "./credential-floor.ts";

const NOW = Date.parse("2026-02-01T00:00:00Z");
const floor = (value?: string) => operatorCredentialFloor({ [CREDENTIAL_FLOOR_ENV]: value }, NOW);

test("no cutoff is set by default, and a past UTC time is used as given", () => {
  assert.equal(floor(), null);
  assert.equal(floor("  "), null);
  assert.equal(floor("2026-01-31T09:00:00Z"), "2026-01-31T09:00:00.000Z");
  assert.equal(floor(" 2026-01-31T09:00Z "), "2026-01-31T09:00:00.000Z");
});

test("a cutoff that cannot be trusted refuses access instead of being ignored", (t) => {
  const logged = t.mock.method(console, "error", () => {});
  for (const value of [
    "yesterday",
    "2026-01-31",
    "2026-01-31T09:00:00", // no zone: the server's own would decide
    "2026-13-31T09:00:00Z",
    "2027-01-31T09:00:00Z", // would refuse every new sign-in as well
  ])
    assert.throws(() => floor(value), isRuntimeDatabaseUnavailable, value);
  assert.equal(logged.mock.callCount(), 5);
});
