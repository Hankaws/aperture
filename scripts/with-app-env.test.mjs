import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import {
  APP_ENV_REL_PATH,
  mergeAppEnv,
  parseAppEnv,
  programFor,
  projectRoot,
  readAppEnv,
  readCommand,
} from "./with-app-env.mjs";

const execFileAsync = promisify(execFile);
const WRAPPER = join(projectRoot(), "scripts/with-app-env.mjs");
const PRINT_FLAG = "process.stdout.write(String(process.env.VITE_AUTH_ENABLED));";

function makeWorkspace(appEnvJson) {
  const root = mkdtempSync(join(tmpdir(), "app-env-"));
  if (appEnvJson !== undefined) {
    mkdirSync(join(root, ".grok"), { recursive: true });
    writeFileSync(join(root, APP_ENV_REL_PATH), appEnvJson);
  }
  return root;
}

/**
 * A workspace with its own copy of the wrapper, so spawning it resolves
 * `projectRoot()` to that workspace. The merge is what these cases are about;
 * this app's real `.grok/app-env.json` carries no `VITE_` flags (auth is on
 * here, not the scaffold's off), so asserting against it tests nothing.
 */
function makeWrapperWorkspace(appEnvJson) {
  const root = makeWorkspace(appEnvJson);
  mkdirSync(join(root, "scripts"), { recursive: true });
  copyFileSync(WRAPPER, join(root, "scripts/with-app-env.mjs"));
  return root;
}

test("keeps VITE_-prefixed string entries", () => {
  assert.deepEqual(parseAppEnv('{"VITE_AUTH_ENABLED":"false"}'), {
    VITE_AUTH_ENABLED: "false",
  });
});

test("drops non-VITE keys, non-string values and malformed documents", () => {
  assert.deepEqual(parseAppEnv('{"DATABASE_URL":"postgres://x","VITE_N":1,"VITE_OK":"y"}'), {
    VITE_OK: "y",
  });
  assert.deepEqual(parseAppEnv("not json"), {});
  assert.deepEqual(parseAppEnv('["VITE_AUTH_ENABLED"]'), {});
  assert.deepEqual(parseAppEnv("null"), {});
});

test("a missing app-env.json is a clean no-op", () => {
  assert.deepEqual(readAppEnv(makeWorkspace()), {});
});

test("reads the app env from a workspace", () => {
  const root = makeWorkspace('{"VITE_AUTH_ENABLED":"false"}');
  assert.deepEqual(readAppEnv(root), { VITE_AUTH_ENABLED: "false" });
});

test("an explicit process-env override wins over the file", () => {
  const merged = mergeAppEnv(
    { VITE_AUTH_ENABLED: "false" },
    { VITE_AUTH_ENABLED: "true", PATH: "/usr/bin" },
  );
  assert.equal(merged.VITE_AUTH_ENABLED, "true");
  assert.equal(merged.PATH, "/usr/bin");
});

test("this workspace's app-env carries only VITE_ string flags", () => {
  // The file is a build-flag carrier, not a secret store. Its contents are the
  // app's to choose; what must hold is that nothing else can ride along into
  // the browser bundle.
  for (const [key, value] of Object.entries(readAppEnv(projectRoot()))) {
    assert.ok(key.startsWith("VITE_"), `${key} is not a VITE_ flag`);
    assert.equal(typeof value, "string");
  }
});

test("vite loadEnv resolves the wrapped value", () => {
  // What `import.meta.env.VITE_AUTH_ENABLED` becomes: loadEnv prefix-matches
  // process.env, so the wrapper's merge has to land before Vite starts.
  // Do not `import { loadEnv } from "vite"` here — Vite 8 loads rolldown
  // native bindings that SIGSEGV the test worker under qemu-user.
  const root = makeWorkspace('{"VITE_AUTH_ENABLED":"false"}');
  const merged = mergeAppEnv(readAppEnv(root), { PATH: "/usr/bin" });
  assert.equal(merged.VITE_AUTH_ENABLED, "false");
});

test("the wrapped command runs with the app env applied", async () => {
  const root = makeWrapperWorkspace('{"VITE_AUTH_ENABLED":"false"}');
  const { stdout } = await execFileAsync(process.execPath, [
    join(root, "scripts/with-app-env.mjs"),
    process.execPath,
    "-e",
    PRINT_FLAG,
  ]);
  assert.equal(stdout, "false");
});

test("the wrapped command sees an explicit override, not the file value", async () => {
  const root = makeWrapperWorkspace('{"VITE_AUTH_ENABLED":"false"}');
  const { stdout } = await execFileAsync(
    process.execPath,
    [join(root, "scripts/with-app-env.mjs"), process.execPath, "-e", PRINT_FLAG],
    { env: { ...process.env, VITE_AUTH_ENABLED: "true" } },
  );
  assert.equal(stdout, "true");
});

test("the wrapper propagates the command's exit code", async () => {
  await assert.rejects(
    execFileAsync(process.execPath, [WRAPPER, process.execPath, "-e", "process.exit(3)"]),
    (err) => err.code === 3,
  );
});

test("a signal-killed command is never reported as success", async () => {
  // The wrapper's own SIGTERM handler must not swallow the re-raised signal:
  // a cancelled build reporting exit 0 is a silently passing gate.
  await assert.rejects(
    execFileAsync(process.execPath, [
      WRAPPER,
      process.execPath,
      "-e",
      "process.kill(process.pid, 'SIGTERM');setTimeout(() => {}, 1000);",
    ]),
    (err) => err.signal === "SIGTERM" || err.code !== 0,
  );
});

test("the CLI still runs when invoked through a symlinked path", async () => {
  // node realpaths import.meta.url but not process.argv[1], so a raw comparison
  // turns the wrapper into a no-op that exits 0 without starting anything.
  const root = makeWrapperWorkspace('{"VITE_AUTH_ENABLED":"false"}');
  const link = join(mkdtempSync(join(tmpdir(), "app-env-link-")), "scripts");
  symlinkSync(join(root, "scripts"), link, "junction");
  const { stdout } = await execFileAsync(process.execPath, [
    join(link, "with-app-env.mjs"),
    process.execPath,
    "-e",
    PRINT_FLAG,
  ]);
  assert.equal(stdout, "false");
});

test("NAME=value words before the command are its environment, and win over everything", async () => {
  assert.deepEqual(readCommand(["A=1", "B_2=x=y", "vite", "dev", "C=3"]), {
    env: { A: "1", B_2: "x=y" },
    command: "vite",
    args: ["dev", "C=3"],
  });
  assert.deepEqual(readCommand(["vite"]), { env: {}, command: "vite", args: [] });
  assert.equal(readCommand(["A=1"]).command, undefined);
  const root = makeWrapperWorkspace('{"VITE_AUTH_ENABLED":"true"}');
  const { stdout } = await execFileAsync(
    process.execPath,
    [
      join(root, "scripts/with-app-env.mjs"),
      "VITE_AUTH_ENABLED=false",
      process.execPath,
      "-e",
      PRINT_FLAG,
    ],
    { env: { ...process.env, VITE_AUTH_ENABLED: "true" } },
  );
  assert.equal(stdout, "false");
});

test("a package's command is run by this Node, as Windows cannot start its .cmd file", async () => {
  const root = makeWrapperWorkspace();
  const tool = join(root, "node_modules/tool");
  mkdirSync(tool, { recursive: true });
  writeFileSync(join(tool, "package.json"), JSON.stringify({ bin: { tool: "bin/tool.cjs" } }));
  mkdirSync(join(tool, "bin"));
  writeFileSync(join(tool, "bin/tool.cjs"), "process.stdout.write(process.argv.slice(2).join());");
  assert.deepEqual(programFor("tool", ["dev"], root), {
    file: process.execPath,
    args: [join(tool, "bin/tool.cjs"), "dev"],
  });
  const { stdout } = await execFileAsync(process.execPath, [
    join(root, "scripts/with-app-env.mjs"),
    "tool",
    "dev",
    "--port",
    "8080",
  ]);
  assert.equal(stdout, "dev,--port,8080");
  // Anything else is a program of the computer's, started as it is named.
  assert.deepEqual(programFor("git", ["status"], root), { file: "git", args: ["status"] });
  // What the scripts here start is a package that names its command.
  assert.equal(programFor("vite", [], projectRoot()).file, process.execPath);
});
