import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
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
const windowsMasks = {
  HOMEDRIVE: "",
  HOMEPATH: "",
  LOGONSERVER: "",
  PATH: "",
  SYSTEMDRIVE: "",
  USERDOMAIN: "",
  USERNAME: "",
  USERPROFILE: "",
};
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
    __CF_USER_TEXT_ENCODING: canary,
    __CF_OTHER: canary,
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
  const clean = portableEnvironment(poison, "linux");
  assert.deepEqual(clean, {
    NODE_ENV: "development",
    APERTURE_MODEL: "replay",
    VITE_AUTH_ENABLED: "false",
    SYSTEMROOT: "C:\\Windows",
    TEMP: "C:\\Temp",
    TMPDIR: "/tmp",
  });
  assert.deepEqual(portableEnvironment(poison, "darwin"), clean);
  assert.deepEqual(portableEnvironment(poison, "win32"), { ...clean, ...windowsMasks });
  const env = portableEnvironment(poison);
  assert.deepEqual(env, process.platform === "win32" ? { ...clean, ...windowsMasks } : clean);
  assert.doesNotThrow(() => assertPortableEnvironment(env));
  for (const key of Object.keys(windowsMasks)) {
    assert.throws(() => assertPortableEnvironment({ ...env, [key]: canary }));
    assert.throws(() => assertPortableEnvironment({ ...env, [key.toLowerCase()]: "" }));
    if (process.platform === "win32") {
      const missing = { ...env };
      delete missing[key];
      assert.throws(() => assertPortableEnvironment(missing));
    }
  }
  assert.throws(() => assertPortableEnvironment({ ...env, __CF_USER_TEXT_ENCODING: canary }));
  assert.throws(() => assertPortableEnvironment({ ...env, __cf_user_text_encoding: canary }));
  assert.throws(() => assertPortableEnvironment({ ...env, __CF_OTHER: canary }));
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
    [worker, [], { ...env, PATH: canary }, /isolated environment/],
    [worker, [], { ...env, __CF_OTHER: canary }, /isolated environment/],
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

test("the actual launcher reaches the isolated Vite worker on every supported OS", (t) => {
  const root = disposableRoot(t);
  const scripts = join(root, "scripts");
  const vite = join(root, "node_modules", "vite");
  const entry = join(vite, "dist", "node");
  mkdirSync(scripts);
  mkdirSync(entry, { recursive: true });
  for (const name of [
    "portable-demo.mjs",
    "portable-demo-server.mjs",
    "portable-demo-config.mjs",
  ]) {
    copyFileSync(fileURLToPath(new URL(name, import.meta.url)), join(scripts, name));
  }
  mkdirSync(join(root, ".grok"));
  writeFileSync(join(root, ".grok", "app-env.json"), canary);
  writeFileSync(join(vite, "package.json"), '{"type":"module"}');
  // A synthetic API verifies the environment at the import boundary and
  // exercises the real worker's guard hooks and listener confirmation without
  // starting a network server or depending on a dev-server startup timeout.
  writeFileSync(
    join(entry, "index.js"),
    `import assert from "node:assert/strict";
const fixed = { NODE_ENV: "development", APERTURE_MODEL: "replay", VITE_AUTH_ENABLED: "false" };
const masks = process.platform === "win32" ? ${JSON.stringify(windowsMasks)} : {};
const allowed = new Set([...Object.keys(fixed), ...Object.keys(masks), "SYSTEMROOT", "WINDIR", "TMP", "TEMP", "TMPDIR"]);
assert.ok(Object.keys(process.env).every((key) => allowed.has(key)), "unexpected environment key");
for (const [key, value] of Object.entries({ ...fixed, ...masks })) {
  assert.ok(process.env[key] === value, "unexpected fixed environment");
}
export async function createServer(options) {
  assert.ok(options.envDir === false && options.mode === "development", "unexpected Vite mode");
  assert.deepEqual(options.server, { host: "127.0.0.1", port: 8081, strictPort: true, open: false, cors: false });
  const guard = options.plugins[0];
  guard.configResolved.handler({ ...options, env: { VITE_AUTH_ENABLED: "false" } });
  guard.configureServer.handler();
  console.log("isolated replay worker reached");
  return {
    async listen() {},
    async close() {},
    httpServer: { address: () => ({ address: "127.0.0.1", port: 8081 }) },
  };
}
`,
  );
  const run = launched(join(scripts, "portable-demo.mjs"), ["--port", "8081"], {
    SYSTEMROOT: process.env.SYSTEMROOT,
    WINDIR: process.env.WINDIR,
    TMP: process.env.TMP,
    TEMP: process.env.TEMP,
    TMPDIR: process.env.TMPDIR,
    PATH: canary,
    USERPROFILE: canary,
    HOME: canary,
    NODE_OPTIONS: "--no-warnings",
    NODE_PATH: canary,
    VITE_SENSITIVE: canary,
    XAI_API_KEY: canary,
    HTTP_PROXY: canary,
    __CF_OTHER: canary,
  });
  assert.equal(run.error, undefined);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /isolated replay worker reached/);
  assert.match(run.stdout, /Portable replay demo: http:\/\/127\.0\.0\.1:8081\/app/);
  assert.doesNotMatch(run.stdout + run.stderr, new RegExp(canary));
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

test("a dangling dotenv link or unavailable-link directory is not treated as absent", (t) => {
  const root = disposableRoot(t);
  const path = join(root, ".env.local");
  const target = join(root, "not-present");
  if (process.platform === "win32") {
    // Windows junctions do not require the file-symlink privilege. Remove the
    // target to exercise a dangling junction; where the capability is denied,
    // still exercise real non-regular metadata and the same refusal.
    mkdirSync(target);
    let hasJunction = true;
    try {
      symlinkSync(target, path, "junction");
    } catch (error) {
      if (!["EPERM", "EACCES", "ENOSYS", "ENOTSUP", "EOPNOTSUPP"].includes(error.code)) {
        throw error;
      }
      hasJunction = false;
      mkdirSync(path);
    }
    rmSync(target, { recursive: true });
    const metadata = lstatSync(path);
    if (hasJunction) assert.ok(metadata.isSymbolicLink());
    else assert.ok(metadata.isDirectory());
  } else {
    // On POSIX the actual dangling symlink is required; creation errors fail.
    symlinkSync(target, path, "file");
    assert.ok(lstatSync(path).isSymbolicLink());
  }
  assert.throws(() => rejectDotenv(root), /without local dotenv configuration/);
});

test("a dotenv FIFO or Windows non-regular substitute is rejected without opening it", (t) => {
  const root = disposableRoot(t);
  const path = join(root, ".env.development");
  if (process.platform === "win32") {
    // Windows does not provide a POSIX filesystem FIFO. A real directory is
    // non-regular metadata at this path and must still be refused.
    mkdirSync(path);
    assert.ok(lstatSync(path).isDirectory());
  } else {
    // On POSIX the actual FIFO is required; missing mkfifo or an error fails.
    const made = spawnSync("mkfifo", [path], { shell: false, timeout: 5_000 });
    assert.equal(made.error, undefined);
    assert.equal(made.status, 0);
    assert.ok(lstatSync(path).isFIFO());
  }
  assert.throws(() => rejectDotenv(root), /without local dotenv configuration/);
});
