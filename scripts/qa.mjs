#!/usr/bin/env node
/**
 * Everything CI runs on a pull request (.github/workflows/ci.yml), in one command, so a change
 * can be checked before it is pushed:
 *
 *   npm run qa                         # every step, about 25 minutes
 *   npm run qa -- --fast               # typecheck, lint and unit tests only
 *   npm run qa -- --only e2e,smoke     # just these steps
 *   npm run qa -- --skip a11y          # all but these
 *
 * Steps, in order: typecheck, lint (and formatting), unit, bundles (Agent Check and Aperture Bot, as their CI jobs
 * build and smoke them), e2e (the demo with sign-in off), smoke (the launch smoke, sign-in on) and
 * a11y (the accessibility audit of a production build). Every step runs even after one fails, as
 * CI's jobs do; each one's output goes to a log in a temporary folder, and the end says which
 * passed, with the end of the log of any that failed. Exits 1 when a step failed.
 *
 * It needs ports 8095 (e2e), 8096 (smoke) and 8097 (a11y) free, and a browser for Playwright
 * (PW_CHROMIUM names one already installed). Without Docker, Aperture Bot's smoke cannot open its
 * pull request: that check alone failing there is reported (!), not counted as a failure. It does not run Agent Check on the pull request, the
 * changelog-line check or the Grok export check, which need GitHub.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isMainModule } from "./with-app-env.mjs";

const STEPS = ["typecheck", "lint", "unit", "bundles", "e2e", "smoke", "a11y"];
const FAST = ["typecheck", "lint", "unit"];

/** Which steps to run, from the arguments, or an error saying why not. */
export function chooseSteps(argv) {
  const list = (flag) => {
    const i = argv.indexOf(flag);
    return i < 0 ? null : (argv[i + 1] ?? "").split(",").filter(Boolean);
  };
  const only = list("--only");
  const skip = list("--skip") ?? [];
  const unknown = [...(only ?? []), ...skip].filter((step) => !STEPS.includes(step));
  if (unknown.length)
    return { error: `Unknown step: ${unknown.join(", ")}. Steps: ${STEPS.join(", ")}.` };
  const picked = argv.includes("--fast") ? FAST : (only ?? STEPS);
  return { steps: STEPS.filter((step) => picked.includes(step) && !skip.includes(step)) };
}

const root = new URL("..", import.meta.url);

/** A step that could not run in full here, for want of something CI has: not a failure. */
const NEEDS_DOCKER = "needs-docker";

/**
 * Whether a smoke's only failed checks are the ones that need Docker: Aperture Bot's smoke opens
 * a pull request from its sandbox container, and a machine without Docker cannot run that one.
 */
export function onlyNeedsDocker(output) {
  const failed = output.split("\n").filter((line) => line.startsWith("✗"));
  return failed.length > 0 && failed.every((line) => /opens a pull request/.test(line));
}

/** Whether Docker answers here. */
function dockerRunning() {
  return new Promise((resolve) => {
    const child = spawn("docker", ["info"], { stdio: "ignore" });
    const timer = setTimeout(() => {
      child.kill();
      resolve(false);
    }, 10_000);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
    child.on("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

/** Runs a command into `log` (appending), resolving to its exit code. */
function run(log, command, args, env = {}) {
  return new Promise((resolve) => {
    writeFileSync(log, `\n$ ${command} ${args.join(" ")}\n`, { flag: "a" });
    const child = spawn(command, args, {
      cwd: root,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
      // On Windows npm is a .cmd file, which only a shell can start.
      shell: process.platform === "win32" && command === "npm",
    });
    const write = (chunk) => writeFileSync(log, chunk, { flag: "a" });
    child.stdout.on("data", write);
    child.stderr.on("data", write);
    child.on("close", (code) => resolve(code ?? 1));
    child.on("error", (error) => {
      write(`${error.message}\n`);
      resolve(1);
    });
  });
}

/** A production build served on `port`, as CI serves one, until `stop()`; null when it never answered. */
async function serve(log, port, env) {
  const child = spawn(
    "node",
    [
      "scripts/with-app-env.mjs",
      "vite",
      "preview",
      "--bypass-lock",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--strictPort",
    ],
    {
      cwd: root,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    },
  );
  const write = (chunk) => writeFileSync(log, chunk, { flag: "a" });
  child.stdout.on("data", write);
  child.stderr.on("data", write);
  const stop = () => {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      // Gone already.
    }
  };
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/`)).ok) return { stop };
    } catch {
      // Not up yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  stop();
  return null;
}

/** Which build is in .vercel/output, so a step that needs the same one does not build it again. */
let built = null;
async function build(log, kind) {
  if (built === kind) return 0;
  built = null;
  const code = await run(
    log,
    "npm",
    ["run", "-s", "build"],
    kind === "demo" ? { VITE_AUTH_ENABLED: "false" } : {},
  );
  if (code === 0) built = kind;
  return code;
}

const steps = {
  typecheck: (log) => run(log, "npm", ["run", "-s", "typecheck"]),
  lint: async (log) => {
    const code = await run(log, "npm", ["run", "-s", "lint"]);
    return code !== 0 ? code : run(log, "npm", ["run", "-s", "format:check"]);
  },
  unit: (log) => run(log, "npm", ["test"]),
  async bundles(log) {
    for (const [command, ...args] of [
      ["npm", "run", "-s", "build:agent-check"],
      ["node", "packages/agent-check/smoke.mjs", "packages/agent-check/dist/index.cjs"],
      ["node", "packages/agent-check/pack-smoke.mjs"],
      ["npm", "run", "-s", "build:aperture-bot"],
    ]) {
      const code = await run(log, command, args);
      if (code !== 0) return code;
    }
    // Its last check opens a pull request from a Docker container: without Docker it cannot run.
    const before = readFileSync(log, "utf8").length;
    const code = await run(log, "node", [
      "packages/aperture-bot/smoke.mjs",
      "packages/aperture-bot/dist/index.cjs",
    ]);
    if (code === 0) return 0;
    const output = readFileSync(log, "utf8").slice(before);
    return onlyNeedsDocker(output) && !(await dockerRunning()) ? NEEDS_DOCKER : code;
  },
  // The demo's settings: no sign-in, recorded runs instead of a model.
  async e2e(log) {
    if ((await build(log, "demo")) !== 0) return 1;
    const server = await serve(log, 8095, { APERTURE_MODEL: "replay", VITE_AUTH_ENABLED: "false" });
    if (!server) return 1;
    try {
      return await run(log, "node", ["scripts/e2e-demo.mjs", "http://127.0.0.1:8095"]);
    } finally {
      server.stop();
    }
  },
  // The live site's settings: sign-in on. The smoke serves the build itself.
  async smoke(log) {
    if ((await build(log, "site")) !== 0) return 1;
    return run(log, "npm", ["run", "-s", "smoke"]);
  },
  // As CI: a password account made for this run, honoured only with no database and a loopback URL.
  async a11y(log) {
    if ((await build(log, "site")) !== 0) return 1;
    const password = `audit-${randomBytes(12).toString("hex")}`;
    const url = "http://127.0.0.1:8097";
    const server = await serve(log, 8097, {
      BETTER_AUTH_URL: url,
      APERTURE_TEST_PASSWORD_ACCOUNTS: JSON.stringify([
        { name: "Audit", email: "audit@example.com", password },
      ]),
    });
    if (!server) return 1;
    try {
      return await run(log, "npm", ["run", "-s", "audit:a11y", "--", url], {
        APERTURE_A11Y_SIGN_IN: `audit@example.com:${password}`,
      });
    } finally {
      server.stop();
    }
  },
};

async function main() {
  const chosen = chooseSteps(process.argv.slice(2));
  if (chosen.error) {
    console.error(chosen.error);
    return 2;
  }
  const logs = mkdtempSync(join(tmpdir(), "aperture-qa-"));
  console.log(`QA: ${chosen.steps.join(", ")}. Logs in ${logs}\n`);
  const results = [];
  for (const name of chosen.steps) {
    const log = join(logs, `${name}.log`);
    const started = Date.now();
    process.stdout.write(`… ${name}`);
    const code = await steps[name](log);
    const seconds = Math.round((Date.now() - started) / 1000);
    const partial = code === NEEDS_DOCKER;
    results.push({ name, ok: code === 0 || partial, partial, log });
    const mark = code === 0 ? "✓" : partial ? "!" : "✗";
    const note = partial
      ? ": Aperture Bot's pull-request check needs Docker, which is not running here; CI runs it"
      : "";
    process.stdout.write(`\r${mark} ${name} (${seconds}s)${note}\n`);
  }
  const failed = results.filter((result) => !result.ok);
  const partial = results.filter((result) => result.partial);
  for (const result of failed) {
    const tail = readFileSync(result.log, "utf8").trimEnd().split("\n").slice(-30).join("\n");
    console.log(`\n--- ${result.name}: the end of ${result.log}\n${tail}`);
  }
  console.log(
    failed.length
      ? `\n${failed.length} of ${results.length} steps failed: ${failed.map((r) => r.name).join(", ")}.`
      : partial.length
        ? `\nAll ${results.length} steps passed, but ${partial.map((r) => r.name).join(", ")} could not run in full here (no Docker).`
        : `\nAll ${results.length} steps passed.`,
  );
  return failed.length ? 1 : 0;
}

if (isMainModule(import.meta.url)) main().then((code) => process.exit(code));
