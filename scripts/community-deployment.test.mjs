import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { assertCommunityDeployment } from "./community-deployment.mjs";
import middleware from "../server/middleware/community-deployment.ts";
import { Route } from "../src/routes/api/sandbox-check.ts";

const REFUSAL = /community build cannot use commercial or unconfirmed deployment configuration/i;
const remote = "postgresql://fixture:example@db.example.invalid/community";
const local = "postgresql://fixture:example@127.0.0.1:5432/community";
const fixture = {
  VERCEL: "1",
  VERCEL_ENV: "production",
  VERCEL_GIT_COMMIT_REF: "acceptance",
  APERTURE_MODEL: "replay",
  DATABASE_URL: remote,
};

test("ordinary core, loopback rehearsal and empty previews need no paid configuration", () => {
  for (const env of [
    {},
    { APERTURE_MODEL: "replay" },
    { DATABASE_URL: local },
    {
      GROK_PROJECT_ID: "rehearsal",
      DATABASE_URL: local,
      APERTURE_DEPLOYMENT_MODE: "self-hosted",
    },
    { VERCEL: "1", VERCEL_ENV: "preview" },
    { APERTURE_DEPLOYMENT_MODE: "self-hosted", DATABASE_URL: remote },
  ])
    assert.doesNotThrow(() => assertCommunityDeployment(env));
});

test("hosted and unknown modes fail closed, even in a replay context", () => {
  for (const mode of ["hosted", "Hosted", " hosted ", "SELF-HOSTED", "selfhosted", "unknown", " "])
    assert.throws(
      () => assertCommunityDeployment({ ...fixture, APERTURE_DEPLOYMENT_MODE: mode }),
      REFUSAL,
    );
});

test("configured commercial namespaces never pass, even in explicitly self-hosted or replay deployments", () => {
  for (const key of [
    "POLAR_ACCESS_TOKEN",
    "VITE_POLAR_CHECKOUT_PRO",
    "PADDLE_API_KEY",
    "STRIPE_SECRET_KEY",
    "APERTURE_POLAR_LIVE_APPROVED",
    "APERTURE_PAID_PLANS_OPEN",
    "APERTURE_CLOUD_CONFIGURATION",
    "APERTURE_BILLING_CONFIG",
  ])
    for (const env of [fixture, { APERTURE_DEPLOYMENT_MODE: "self-hosted" }]) {
      assert.throws(
        () => assertCommunityDeployment({ ...env, [key]: "PRIVATE-CANARY" }),
        (error) =>
          REFUSAL.test(error.message) &&
          !error.message.includes("PRIVATE-CANARY") &&
          !error.message.includes(key),
      );
    }
});

test("published and remote database deployments require an explicit independent mode", () => {
  for (const env of [
    { GROK_PROJECT_ID: "fixture" },
    { GROK_PROJECT_ID: "fixture", APERTURE_MODEL: "replay" },
    { VERCEL: "1", VERCEL_ENV: "production" },
    { DATABASE_URL: remote },
    { DATABASE_URL: `${local}?host=db.example.invalid` },
    { DATABASE_URL: `${local}?hostaddr=192.0.2.2` },
    { DATABASE_URL: "malformed" },
  ])
    assert.throws(() => assertCommunityDeployment(env), REFUSAL);
});

test("deployed replay and branch names do not bypass explicit mode", () => {
  for (const ref of ["acceptance", "staging", "main", "feature/acceptance"]) {
    assert.throws(
      () => assertCommunityDeployment({ ...fixture, VERCEL_GIT_COMMIT_REF: ref }),
      REFUSAL,
    );
    assert.doesNotThrow(() =>
      assertCommunityDeployment({
        ...fixture,
        VERCEL_GIT_COMMIT_REF: ref,
        APERTURE_DEPLOYMENT_MODE: "self-hosted",
      }),
    );
  }
});

test("the deployed runtime middleware refuses before invoking another handler", async () => {
  const key = "APERTURE_DEPLOYMENT_MODE";
  const saved = process.env[key];
  let called = 0;
  try {
    process.env[key] = "hosted";
    const refusal = await middleware({}, () => {
      called++;
      return new Response("bad");
    });
    assert.equal(refusal.status, 503);
    assert.equal(refusal.headers.get("cache-control"), "no-store");
    assert.equal(called, 0);
    process.env[key] = "self-hosted";
    const allowed = await middleware({}, () => {
      called++;
      return new Response("ok");
    });
    assert.equal(await allowed.text(), "ok");
    assert.equal(called, 1);
  } finally {
    if (saved === undefined) delete process.env[key];
    else process.env[key] = saved;
  }
});

test("the direct migrator rejects before opening even an unreachable database", () => {
  const result = spawnSync(
    process.execPath,
    ["--experimental-strip-types", fileURLToPath(new URL("./migrate.mjs", import.meta.url))],
    {
      encoding: "utf8",
      timeout: 15000,
      env: {
        PATH: process.env.PATH,
        DATABASE_URL: "postgresql://fixture:PRIVATE-CANARY@127.0.0.1:1/community",
        APERTURE_DEPLOYMENT_MODE: "hosted",
      },
    },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, REFUSAL);
  assert.doesNotMatch(
    result.stdout + result.stderr,
    /PRIVATE-CANARY|ECONNREFUSED|\[migrate\] failed/,
  );
});

test("the actual sandbox diagnostic GET stays disabled with the legacy flag and inert credentials set", async () => {
  const keys = ["APERTURE_SANDBOX_CHECK", "APERTURE_SANDBOX", "VERCEL_SANDBOX_TOKEN"];
  const saved = keys.map((key) => process.env[key]);
  keys.forEach((key, i) => {
    process.env[key] = ["1", "vercel-oidc", "PRIVATE-CANARY"][i];
  });
  try {
    const response = await Route.options.server.handlers.GET();
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(await response.text(), "Not found");
    assert.equal(typeof Route.options.server.handlers.POST, "function");
  } finally {
    keys.forEach((key, i) => {
      if (saved[i] === undefined) delete process.env[key];
      else process.env[key] = saved[i];
    });
  }
});
