import assert from "node:assert/strict";
import test from "node:test";
import { directGoogle } from "./direct-google.ts";

const settings: Record<string, string> = {
  VITE_AUTH_ENABLED: "true",
  APERTURE_GOOGLE_CLIENT_ID: "example",
  APERTURE_GOOGLE_CLIENT_SECRET: "test-only",
  BETTER_AUTH_URL: "https://app.example.com",
  BETTER_AUTH_SECRET: "s".repeat(32),
};
const get = (key: string) => settings[key];

test("direct Google requires complete configuration and never replaces the broker", () => {
  assert.deepEqual(directGoogle(get, false), { clientId: "example", clientSecret: "test-only" });
  assert.equal(directGoogle(get, true), undefined);
  for (const missing of Object.keys(settings))
    assert.equal(
      directGoogle((k) => (k === missing ? undefined : get(k)), false),
      undefined,
    );
  for (const [key, value] of Object.entries({
    VITE_AUTH_ENABLED: "false",
    BETTER_AUTH_SECRET: "short",
    APERTURE_GOOGLE_CLIENT_SECRET: "   ",
  }))
    assert.equal(
      directGoogle((k) => (k === key ? value : get(k)), false),
      undefined,
    );
});
test("registration requires an explicit HTTPS origin", () => {
  for (const url of [
    "bad",
    "http://example.com",
    "https://example.com/path",
    "https://user@example.com",
    "https://example.com?x=1",
  ])
    assert.equal(
      directGoogle((k) => (k === "BETTER_AUTH_URL" ? url : get(k)), false),
      undefined,
    );
});
