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
    const context = await browser.newContext({
      serviceWorkers: "block",
      viewport: { width: 1440, height: 900 },
    });
    // Block off-origin browser HTTP requests, including first navigation of a popup.
    // This is not a server network sandbox.
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
    const page = await context.newPage();
    const errors = [];
    let blockedWorkerHarnessErrors = 0;
    page.on("pageerror", (error) => {
      // Pinned Playwright's serviceWorkers:"block" initializer reads
      // navigator.serviceWorker in opaque-origin sandboxed preview frames.
      // Chromium may throw before any application script runs there. Match
      // only that exact anonymous injected initializer, not app exceptions.
      if (
        error.name === "SecurityError" &&
        error.message ===
          "Failed to read the 'serviceWorker' property from 'Navigator': Service worker is disabled because the context is sandboxed and lacks the 'allow-same-origin' flag." &&
        error.stack ===
          `SecurityError: ${error.message}\n    at <anonymous>:3:15\n    at <anonymous>:5:7`
      ) {
        blockedWorkerHarnessErrors += 1;
        return;
      }
      errors.push(error.name);
    });
    const posts = [];
    const isAgentResponse = (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).origin === origin &&
      new URL(response.url()).pathname === "/api/agent";
    page.on("response", (response) => {
      if (response.request().method() === "POST" && new URL(response.url()).origin === origin) {
        posts.push(response.status());
      }
    });
    await page.goto(origin + "/app", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Try the demo" }).click({ timeout: 60000 });
    const planResponse = page.waitForResponse(isAgentResponse, { timeout: 60000 });
    await page.getByRole("button", { name: "Fix the off-by-one in listTasks" }).click();
    const plan = await planResponse;
    assert.equal(plan.status(), 200);
    assert.match(plan.headers()["content-type"] ?? "", /text\/event-stream/);
    const build = page.getByRole("button", { name: /Build it/ }).first();
    await build.waitFor({ timeout: 60000 });
    const replayResponse = page.waitForResponse(isAgentResponse, { timeout: 60000 });
    await build.click();
    const replay = await replayResponse;
    assert.equal(replay.status(), 200);
    assert.match(replay.headers()["content-type"] ?? "", /text\/event-stream/);
    await page.waitForFunction(
      () => document.body.innerText.includes("Changed: src/store.ts"),
      undefined,
      { timeout: 60000 },
    );
    await page.keyboard.press("Control+Shift+B");
    const review = page.locator('[role="dialog"] section[aria-label="Review"] li');
    await review.waitFor({ timeout: 15000 });
    assert.equal(await review.count(), 1);
    assert.match(await review.innerText(), /Fix the off-by-one in listTasks/);
    await page.keyboard.press("Escape");
    const editor = page.locator(".cm-content").first();
    await editor.waitFor({ timeout: 15000 });
    await page.waitForFunction(
      () =>
        /tasks\.slice\(start, start \+ pageSize\)/.test(
          document.querySelector(".cm-content")?.textContent ?? "",
        ),
      undefined,
      { timeout: 15000 },
    );
    assert.deepEqual(
      posts.filter((status) => status >= 400),
      [],
    );
    assert.deepEqual(errors, []);
    if (blockedWorkerHarnessErrors > 0) {
      console.log(
        "Playwright service-worker block initializer hit",
        blockedWorkerHarnessErrors,
        "opaque sandbox frame(s); no application page errors.",
      );
    }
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
