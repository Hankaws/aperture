import assert from "node:assert/strict";
import test from "node:test";
import { google } from "better-auth/social-providers";
import { directGoogle } from "./direct-google.ts";

const settings: Record<string, string> = {
  VITE_AUTH_ENABLED: "true",
  APERTURE_GOOGLE_CLIENT_ID: "example",
  APERTURE_GOOGLE_CLIENT_SECRET: "test-only",
  BETTER_AUTH_URL: "https://app.example.com",
  BETTER_AUTH_SECRET: "s".repeat(32),
};
const get = (key: string) => settings[key];

test("direct Google requires complete configuration", () => {
  assert.deepEqual(directGoogle(get), {
    clientId: "example",
    clientSecret: "test-only",
    prompt: "select_account",
  });
  assert.equal(
    directGoogle(() => undefined),
    undefined,
  );
  for (const missing of Object.keys(settings))
    assert.equal(
      directGoogle((k) => (k === missing ? undefined : get(k))),
      undefined,
      missing,
    );
  for (const [key, value] of Object.entries({
    VITE_AUTH_ENABLED: "false",
    BETTER_AUTH_SECRET: "short",
    APERTURE_GOOGLE_CLIENT_ID: "   ",
    APERTURE_GOOGLE_CLIENT_SECRET: "   ",
  }))
    assert.equal(
      directGoogle((k) => (k === key ? value : get(k))),
      undefined,
      key,
    );
});

test("complete direct Google configuration takes precedence over injected broker credentials", () => {
  const hosted: Record<string, string> = {
    ...settings,
    BETTER_AUTH_URL: "https://aperturesais.grok.me",
    GROK_AUTH_CLIENT_ID: "broker-id",
    GROK_AUTH_CLIENT_SECRET: "broker-test-only",
  };
  assert.deepEqual(
    directGoogle((k) => hosted[k]),
    {
      clientId: "example",
      clientSecret: "test-only",
      prompt: "select_account",
    },
  );
  for (const missing of Object.keys(settings))
    assert.equal(
      directGoogle((k) => (k === missing ? undefined : hosted[k])),
      undefined,
      missing,
    );
  const brokerOnly = { ...hosted };
  delete brokerOnly.APERTURE_GOOGLE_CLIENT_ID;
  delete brokerOnly.APERTURE_GOOGLE_CLIENT_SECRET;
  assert.equal(
    directGoogle((k) => (brokerOnly as Record<string, string>)[k]),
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
      directGoogle((k) => (k === "BETTER_AUTH_URL" ? url : get(k))),
      undefined,
    );
});

test("direct Google authorization asks returning users to choose an account", async () => {
  const config = directGoogle(get);
  assert.ok(config);
  assert.equal(config.prompt, "select_account");
  const url = new URL(
    await google(config).createAuthorizationURL({
      state: "state",
      codeVerifier: "verifier",
      redirectURI: "https://app.example.com/api/auth/callback/google",
    }),
  );
  assert.equal(url.origin, "https://accounts.google.com");
  assert.equal(url.searchParams.get("prompt"), "select_account");
});
