#!/usr/bin/env node
/** Smoke test a trusted local build in a fresh directory outside the checkout. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { chromium } from "playwright";
import { isMigrationFile } from "./migration-plan.mjs";
import { verifyArtifact } from "./portable-node-artifact.mjs";
import { nodeEnvironment } from "./portable-node-config.mjs";
import { testBrowserOptions } from "./test-browser.mjs";

const port = 8098;
const origin = "http://127.0.0.1:" + port;
const version = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;
const shipped = readdirSync(new URL("../migrations/", import.meta.url)).filter(
  isMigrationFile,
).length;

async function probe(path, status, options = {}) {
  const res = await fetch(origin + path, {
    ...options,
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  assert.equal(res.status, status, path + " returned " + res.status);
  assert.match(res.headers.get("content-security-policy") ?? "", /frame-ancestors 'self'/);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.has("access-control-allow-origin"), false);
  return res;
}

async function exercise() {
  const health = await (await probe("/api/health", 200)).json();
  assert.equal(health.ok, true);
  assert.equal(health.version, version);
  assert.equal(health.database.source, "pglite");
  assert.equal(health.database.reachable, true);
  assert.ok(shipped > 0);
  assert.equal(health.migrations.shipped, shipped);
  assert.deepEqual(health.migrations.pending, []);
  await probe("/", 403, { headers: { "X-Forwarded-Host": "other.invalid" } });
  await probe("/api/health", 403, { method: "POST", headers: { Origin: "https://other.invalid" } });
  await probe("/api/health", 405, { method: "OPTIONS" });
  console.log(
    "Standalone health and request guards passed for",
    version,
    "with",
    shipped,
    "migrations.",
  );

  const browser = await chromium.launch(testBrowserOptions());
  try {
    const page = await browser.newPage({ serviceWorkers: "block" });
    // The demo must work without any external page resources.
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.name));
    const posts = [];
    page.on("response", (response) => {
      if (response.request().method() === "POST" && new URL(response.url()).origin === origin) {
        posts.push(response.status());
      }
    });
    await page.goto(origin + "/app", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Try the demo" }).click({ timeout: 60000 });
    await page.getByRole("button", { name: "Fix the off-by-one in listTasks" }).click();
    await page
      .getByRole("button", { name: /Build it/ })
      .first()
      .click({ timeout: 60000 });
    await page.waitForFunction(
      () => document.body.innerText.includes("Changed: src/store.ts"),
      undefined,
      { timeout: 60000 },
    );
    assert.ok(
      posts.some((status) => status >= 200 && status < 300),
      "expected a successful replay POST",
    );
    assert.deepEqual(
      posts.filter((status) => status >= 400),
      [],
    );
    assert.deepEqual(errors, []);
    console.log("Chromium staged the recorded src/store.ts fix.");
  } finally {
    await browser.close();
  }
}

async function run(source) {
  const env = nodeEnvironment(process.env);
  verifyArtifact(source);
  const temp = mkdtempSync(join(tmpdir(), "aperture-replay-"));
  try {
    const copy = join(temp, "Replay #1");
    cpSync(source, copy, { recursive: true, errorOnExist: true, force: false });
    const child = spawn(process.execPath, [join(copy, "launch.mjs"), "--port", String(port)], {
      cwd: temp,
      env,
      stdio: ["ignore", "pipe", "inherit"],
    });
    const closed = new Promise((resolve) => child.once("close", resolve));
    child.on("error", (error) => console.error("Could not launch replay:", error.code));
    const lines = createInterface({ input: child.stdout });
    const timer = setTimeout(() => child.kill(), 45000);
    try {
      let ready = false;
      for await (const line of lines) {
        if (line === "Standalone replay: " + origin + "/app") {
          ready = true;
          break;
        }
      }
      clearTimeout(timer);
      child.stdout.resume();
      assert.ok(ready, "the relocated launcher did not announce its own listener");
      await exercise();
      assert.equal(child.exitCode, null);
    } finally {
      clearTimeout(timer);
      child.kill();
      await closed;
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv.length !== 3) throw new Error("Pass a single trusted portable output directory.");
await run(resolve(process.argv[2]));
