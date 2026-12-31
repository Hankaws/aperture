import assert from "node:assert/strict";
import test from "node:test";
import {
  waitForAccountDeletion,
  fixtureAccounts,
  previewEnvironment,
  previewAnnounced,
} from "./smoke-projects.mjs";

test("project acceptance uses only newly generated local account credentials", () => {
  const first = fixtureAccounts();
  const second = fixtureAccounts();
  assert.equal(first.length, 2);
  assert.notEqual(first[0].email, first[1].email);
  assert.notEqual(first[0].password, first[1].password);
  assert.notEqual(first[0].email, second[0].email);
  for (const account of first) {
    assert(account.email.endsWith("@example.com"));
    assert.match(account.password, /^[0-9a-f]{48}$/);
  }
});

test("disposable preview does not inherit real database, provider, auth or billing settings", () => {
  const accounts = fixtureAccounts();
  const env = previewEnvironment(8123, "/tmp/disposable", accounts, {
    PATH: "/bin",
    HOME: "/real-home",
    DATABASE_URL: "postgres://production",
    BETTER_AUTH_URL: "https://production.example",
    BETTER_AUTH_SECRET: "real-secret",
    XAI_API_KEY: "real-provider-key",
    PADDLE_API_KEY: "real-billing-key",
    APERTURE_TEST_PASSWORD_ACCOUNTS: "real-account",
    GROK_GATE_ORIGIN: "https://production.example",
    APERTURE_CRON_SECRET: "real-cron",
    NODE_OPTIONS: "--require=/untrusted",
    VITE_PUBLIC_HOSTNAME: "production.example",
  });
  assert.deepEqual(
    Object.keys(env).sort(),
    [
      "APERTURE_TEST_PASSWORD_ACCOUNTS",
      "BETTER_AUTH_SECRET",
      "BETTER_AUTH_URL",
      "CI",
      "DATABASE_URL",
      "GROK_AUTH_CLIENT_ID",
      "GROK_AUTH_CLIENT_SECRET",
      "GROK_AUTH_ISSUER",
      "HOME",
      "PATH",
      "TMPDIR",
      "VITE_AUTH_ENABLED",
    ].sort(),
  );
  assert.equal(env.DATABASE_URL, "");
  assert.equal(env.BETTER_AUTH_URL, "http://127.0.0.1:8123");
  assert.equal(env.HOME, "/tmp/disposable");
  assert.equal(env.VITE_AUTH_ENABLED, "true");
  assert.equal(env.GROK_AUTH_ISSUER, env.BETTER_AUTH_URL);
  assert.equal(env.GROK_AUTH_CLIENT_ID, "disposable-smoke");
  assert.match(env.GROK_AUTH_CLIENT_SECRET, /^[0-9a-f]{64}$/);
  assert.equal(env.PATH, "/bin");
  assert.match(env.BETTER_AUTH_SECRET, /^[0-9a-f]{64}$/);
  assert.deepEqual(JSON.parse(env.APERTURE_TEST_PASSWORD_ACCOUNTS), accounts);
  assert.throws(() => previewEnvironment(0, "/tmp/disposable", accounts));
});

test("preview readiness accepts ANSI-colored Vite output only for the chosen exact port", () => {
  const log = "\u001b[36mhttp://127.0.0.1:\u001b[1m45685\u001b[22m/\u001b[39m";
  assert(previewAnnounced(log, 45685));
  assert(previewAnnounced("Local: http://127.0.0.1:45685/", 45685));
  assert(!previewAnnounced(log, 4568));
  assert(!previewAnnounced(log, 45686));
  assert(!previewAnnounced("http://another.test:45685/", 45685));
});

test("deletion requires the homepage and surfaces a short-lived refusal without the toast body", async () => {
  const base = "https://acceptance.example";
  const pending = new Promise(() => {});
  const page = {
    waitForURL: (url) => {
      assert.equal(url, base + "/");
      return pending;
    },
    getByText: (text) => ({
      waitFor: () =>
        "Account deletion is temporarily unavailable. Sensitive detail".includes(text)
          ? Promise.resolve()
          : pending,
    }),
  };
  await assert.rejects(waitForAccountDeletion(page, base), {
    message:
      "Account deletion refused (journal preflight failed). Check the deployment logs before retrying.",
  });
  await waitForAccountDeletion(
    {
      ...page,
      getByText: () => ({ waitFor: () => pending }),
      waitForURL: async (url) => assert.equal(url, base + "/"),
    },
    base,
  );
});
