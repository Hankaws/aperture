import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  assertPortableEnvironment,
  portableEnvironment,
  portablePort,
  rejectDotenv,
} from "./portable-demo-config.mjs";

const script = fileURLToPath(new URL("./portable-demo.mjs", import.meta.url));
const worker = fileURLToPath(new URL("./portable-demo-server.mjs", import.meta.url));
const canary = "SYNTHETIC_PRIVATE_VALUE_NOT_FOR_OUTPUT";
const launched = (file, args, env) =>
  spawnSync(process.execPath, [file, ...args], {
    env,
    encoding: "utf8",
    timeout: 10_000,
    shell: false,
  });

function disposableRoot(t) {
  const root = mkdtempSync(join(tmpdir(), "portable-demo-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("only a bounded explicit decimal port is accepted", () => {
  assert.equal(portablePort([]), 8080);
  for (const port of [1024, 8081, 65535]) {
    assert.equal(portablePort(["--port", String(port)]), port);
  }
  for (const args of [
    ["--host", "0.0.0.0"],
    ["--port"],
    ["--port", "0"],
    ["--port", "1023"],
    ["--port", "65536"],
    ["--port", "08080"],
    ["--port", "+8080"],
    ["--port", "8080.0"],
    ["--port", "8e3"],
    ["--port=8080"],
    ["--port", "8080", "--port", "8081"],
    ["--mode", "production"],
    ["--config", canary],
    ["--", "--port", "8080"],
  ]) {
    assert.throws(
      () => portablePort(args),
      (error) => {
        assert.match(error.message, /^Usage: npm run portable:demo/);
        assert.ok(!error.message.includes(canary));
        return true;
      },
    );
  }
});

test("the child environment includes only OS necessities and fixed replay values", () => {
  const poison = {
    Path: canary,
    HOME: canary,
    USERPROFILE: canary,
    NODE_OPTIONS: canary,
    NODE_PATH: canary,
    npm_config_registry: canary,
    XAI_API_KEY: canary,
    OPENAI_API_KEY: canary,
    BETTER_AUTH_SECRET: canary,
    GITHUB_TOKEN: canary,
    APERTURE_GITHUB_READ_TOKEN: canary,
    APERTURE_SCHEDULE_SECRET: canary,
    APERTURE_DEPLOYMENT_MODE: "hosted",
    APERTURE_PUBLIC_DEMO: "1",
    VITE_PUBLIC_HOSTNAME: canary,
    VITE_SENSITIVE: canary,
    VITE_AUTH_ENABLED: "true",
    APERTURE_MODEL: "xai",
    NODE_ENV: "production",
    DATABASE_URL: "",
    GROK_PROJECT_ID: "",
    HTTP_PROXY: canary,
    PORT: "9000",
    SystemRoot: "C:\\Windows",
    temp: "C:\\Temp",
    TMPDIR: "/tmp",
  };
  Object.defineProperty(poison, "IGNORED_SECRET", {
    enumerable: true,
    get() {
      throw new Error("An ignored value must not be read.");
    },
  });
  const env = portableEnvironment(poison);
  assert.deepEqual(env, {
    NODE_ENV: "development",
    APERTURE_MODEL: "replay",
    VITE_AUTH_ENABLED: "false",
    SYSTEMROOT: "C:\\Windows",
    TEMP: "C:\\Temp",
    TMPDIR: "/tmp",
  });
  assert.doesNotThrow(() => assertPortableEnvironment(env));
  assert.throws(() => assertPortableEnvironment({ ...env, VITE_SENSITIVE: canary }));
  assert.throws(() => assertPortableEnvironment({ ...env, APERTURE_MODEL: "xai" }));
  assert.throws(() => assertPortableEnvironment({ ...env, NODE_OPTIONS: canary }));
  assert.throws(() => assertPortableEnvironment({}));
});

test("database and Grok/Vercel deployment context are refused without echoing values", () => {
  for (const key of [
    "DATABASE_URL",
    "database_url",
    "APERTURE_DELETION_LEDGER_DATABASE_URL",
    "GROK_PROJECT_ID",
    "GROK_AUTH_CLIENT_ID",
    "GROK_AUTH_CLIENT_SECRET",
    "GROK_PREVIEW_CLIENT_SECRET",
    "GROK_GATE_ORIGIN",
    "GROK_CONNECTOR_ACCESS_TOKEN",
    "VERCEL",
    "VERCEL_PROJECT_ID",
  ]) {
    assert.throws(
      () => portableEnvironment({ [key]: canary }),
      (error) => {
        assert.match(error.message, /cannot run with database or deployment configuration/);
        assert.ok(!error.message.includes(canary));
        return true;
      },
    );
  }
});

test("the launcher and direct worker fail closed before starting Vite", () => {
  const env = portableEnvironment({
    SYSTEMROOT: process.env.SYSTEMROOT,
    WINDIR: process.env.WINDIR,
    TMP: process.env.TMP,
    TEMP: process.env.TEMP,
    TMPDIR: process.env.TMPDIR,
  });
  for (const [file, args, supplied, message] of [
    [script, ["--host", canary], env, /Usage:/],
    [script, [], { ...env, DATABASE_URL: canary }, /database or deployment configuration/],
    [
      script,
      [],
      { ...env, GROK_AUTH_CLIENT_SECRET: canary },
      /database or deployment configuration/,
    ],
    [worker, [], { ...env, VITE_SENSITIVE: canary }, /isolated environment/],
    [worker, [], { ...env, APERTURE_MODEL: "xai" }, /isolated environment/],
  ]) {
    const run = launched(file, args, supplied);
    assert.equal(run.error, undefined);
    assert.notEqual(run.status, 0);
    const output = run.stdout + run.stderr;
    assert.match(output, message);
    assert.doesNotMatch(output, new RegExp(canary));
    assert.doesNotMatch(output, /Portable replay demo: http/);
  }
});

test("all development-mode dotenv paths are rejected by existence, not contents", (t) => {
  const root = disposableRoot(t);
  mkdirSync(join(root, ".grok"));
  writeFileSync(join(root, ".grok", "app-env.json"), canary);
  writeFileSync(join(root, ".env.example"), canary);
  assert.doesNotThrow(() => rejectDotenv(root));
  for (const name of [".env", ".env.local", ".env.development", ".env.development.local"]) {
    const path = join(root, name);
    writeFileSync(path, canary, { mode: process.platform === "win32" ? 0o600 : 0o000 });
    assert.throws(
      () => rejectDotenv(root),
      (error) => {
        assert.match(error.message, /requires a checkout without local dotenv configuration/);
        assert.ok(!error.message.includes(canary));
        return true;
      },
    );
    rmSync(path);
  }
  mkdirSync(join(root, ".env"));
  assert.throws(() => rejectDotenv(root), /without local dotenv configuration/);
});

test("a dangling dotenv symlink is not treated as absent", (t) => {
  const root = disposableRoot(t);
  try {
    symlinkSync(join(root, "not-present"), join(root, ".env.local"), "file");
  } catch (error) {
    if (["EPERM", "EACCES", "ENOSYS"].includes(error.code)) {
      t.skip("Creating symlinks is not available on this runner.");
      return;
    }
    throw error;
  }
  assert.throws(() => rejectDotenv(root), /without local dotenv configuration/);
});

test(
  "a dotenv FIFO is rejected without opening and blocking on it",
  { skip: process.platform === "win32" },
  (t) => {
    const root = disposableRoot(t);
    const made = spawnSync("mkfifo", [join(root, ".env.development")], {
      shell: false,
      timeout: 5_000,
    });
    if (made.error?.code === "ENOENT") {
      t.skip("mkfifo is unavailable on this runner.");
      return;
    }
    assert.equal(made.error, undefined);
    assert.equal(made.status, 0);
    assert.throws(() => rejectDotenv(root), /without local dotenv configuration/);
  },
);
