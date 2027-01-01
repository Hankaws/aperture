import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test } from "node:test";
import { createServer } from "node:http";
import { connect } from "node:net";
import { fileURLToPath } from "node:url";
import {
  allocateNodeOutput,
  assertNodeEnvironment,
  clearNodePreviewPointer,
  NODE_OUTPUT_KEY,
  NODE_PORT_KEY,
  nodeEnvironment,
  nodeRuntimePort,
  portableNitroOptions,
  preflightNodeBuild,
  validateNodeOutput,
} from "./portable-node-config.mjs";
import { packageArtifact, verifyArtifact } from "./portable-node-artifact.mjs";
import {
  guardedServer,
  LOCAL_HEADERS,
  protectResponse,
  requestStatus,
} from "./portable-node-guard.mjs";

function temp(t) {
  const root = mkdtempSync(join(tmpdir(), "portable-node-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function buildRoot(t) {
  const root = temp(t);
  mkdirSync(join(root, "node_modules"));
  writeFileSync(join(root, "package.json"), "{}");
  return root;
}

test("standalone environment is fixed, rejects deployment context and checks its internal markers", () => {
  const supplied = {
    NODE_OPTIONS: "synthetic",
    NODE_PATH: "synthetic",
    HOME: "synthetic",
    XDG_CONFIG_HOME: "synthetic",
    VITE_AUTH_ENABLED: "true",
    APERTURE_MODEL: "xai",
    APERTURE_SCHEDULE_SECRET: "synthetic",
    NITRO_HOST: "0.0.0.0",
    Path: "synthetic",
    USERPROFILE: "synthetic",
    __CF_USER_TEXT_ENCODING: "synthetic",
  };
  const clean = nodeEnvironment(supplied, "linux");
  assert.deepEqual(clean, {
    NODE_ENV: "production",
    APERTURE_MODEL: "replay",
    VITE_AUTH_ENABLED: "false",
  });
  assert.throws(() => nodeEnvironment({ DATABASE_URL: "synthetic" }), /database or deployment/);
  assert.throws(() => nodeEnvironment({ GROK_PROJECT_ID: "synthetic" }), /database or deployment/);
  const windows = nodeEnvironment(supplied, "win32");
  assert.deepEqual(windows, {
    ...clean,
    HOMEDRIVE: "",
    HOMEPATH: "",
    LOGONSERVER: "",
    PATH: "",
    SYSTEMDRIVE: "",
    USERDOMAIN: "",
    USERNAME: "",
    USERPROFILE: "",
  });
  const runtime = { ...nodeEnvironment(supplied), [NODE_PORT_KEY]: "8081" };
  assert.throws(() => nodeRuntimePort({ ...runtime, PATH: "synthetic" }));
  assert.throws(() => nodeRuntimePort({ ...runtime, USERPROFILE: "synthetic" }));
  assert.throws(() => nodeRuntimePort({ ...runtime, __CF_USER_TEXT_ENCODING: "synthetic" }));
  assert.throws(() => nodeRuntimePort({ ...runtime, __CF_OTHER: "synthetic" }));
  assert.equal(nodeRuntimePort(runtime), 8081);
  assert.throws(() => nodeRuntimePort({ ...runtime, VITE_AUTH_ENABLED: "true" }));
  assert.throws(() => nodeRuntimePort({ ...runtime, HOST: "0.0.0.0" }));
  assert.throws(() => nodeRuntimePort({ ...runtime, [NODE_PORT_KEY]: "65536" }));
  assert.throws(() => assertNodeEnvironment(clean, NODE_OUTPUT_KEY));
});

test("production dotenv, extra Nitro config and prior preview pointer are refused unchanged", (t) => {
  const root = buildRoot(t);
  for (const name of [
    ".env",
    ".env.local",
    ".env.production",
    ".env.production.local",
    ".nitrorc",
    "nitro.config.ts",
  ]) {
    const file = join(root, name);
    writeFileSync(file, "synthetic-only");
    assert.throws(() => preflightNodeBuild(root));
    assert.equal(readFileSync(file, "utf8"), "synthetic-only");
    rmSync(file);
  }
  const directory = join(root, "node_modules", ".nitro");
  mkdirSync(directory);
  const pointer = join(directory, "last-build.json");
  writeFileSync(pointer, '{"outputDir":"elsewhere"}');
  assert.throws(() => preflightNodeBuild(root), /already exists/);
  assert.throws(() => clearNodePreviewPointer(root, join(root, "different")), /left untouched/);
  assert.equal(readFileSync(pointer, "utf8"), '{"outputDir":"elsewhere"}');
});

test("c12's hidden config directory is rejected without opening it", (t) => {
  const root = buildRoot(t);
  const hidden = join(root, ".config");
  mkdirSync(hidden);
  const config = join(hidden, "nitro.config.mjs");
  const text = 'throw new Error("synthetic config must not execute");';
  writeFileSync(config, text);
  assert.throws(() => preflightNodeBuild(root), /without additional Nitro configuration/);
  assert.equal(readFileSync(config, "utf8"), text);
  rmSync(hidden, { recursive: true });
  writeFileSync(hidden, "synthetic");
  assert.throws(() => preflightNodeBuild(root), /without additional Nitro configuration/);
  rmSync(hidden);
  const target = join(root, "missing-dir");
  if (process.platform === "win32") {
    mkdirSync(target);
    symlinkSync(target, hidden, "junction");
    rmSync(target, { recursive: true });
  } else {
    symlinkSync(target, hidden, "dir");
  }
  assert.ok(lstatSync(hidden).isSymbolicLink());
  assert.throws(() => preflightNodeBuild(root), /without additional Nitro configuration/);
});

test("a non-regular hidden config is refused without opening it", (t) => {
  const root = buildRoot(t);
  const hidden = join(root, ".config");
  if (process.platform === "win32") {
    // Windows has directory junctions instead of POSIX filesystem FIFOs.
    symlinkSync(temp(t), hidden, "junction");
    assert.ok(lstatSync(hidden).isSymbolicLink());
  } else {
    const made = spawnSync("mkfifo", [hidden], { shell: false, timeout: 5000 });
    assert.equal(made.error, undefined);
    assert.equal(made.status, 0);
    assert.ok(lstatSync(hidden).isFIFO());
  }
  assert.throws(() => preflightNodeBuild(root), /without additional Nitro configuration/);
});

test("only a fresh generated output is accepted and only its own pointer is removed", (t) => {
  const root = buildRoot(t);
  preflightNodeBuild(root);
  assert.deepEqual(portableNitroOptions(root, "build", false, {}), {});
  const output = allocateNodeOutput(root);
  const source = {
    ...nodeEnvironment({}),
    [NODE_OUTPUT_KEY]: output,
    XDG_CONFIG_HOME: join(output, "..", "config"),
  };
  assert.equal(validateNodeOutput(root, output), output);
  assert.equal(portableNitroOptions(root, "build", false, source).preset, "node-middleware");
  assert.throws(() => portableNitroOptions(root, "serve", false, source));
  assert.throws(() => portableNitroOptions(root, "build", true, source));
  assert.throws(() => validateNodeOutput(root, join(root, "outside")));
  assert.throws(() =>
    portableNitroOptions(root, "build", false, { ...source, XDG_CONFIG_HOME: root }),
  );
  mkdirSync(output);
  assert.throws(() => validateNodeOutput(root, output), /not empty/);
  const directory = join(root, "node_modules", ".nitro");
  mkdirSync(directory);
  const pointer = join(directory, "last-build.json");
  writeFileSync(pointer, JSON.stringify({ outputDir: relative(pointer, output) }));
  clearNodePreviewPointer(root, output);
  assert.equal(lstatSync(pointer, { throwIfNoEntry: false }), undefined);
});

test("symlink ancestors are refused even when they lead to a real directory", (t) => {
  const root = buildRoot(t);
  const outside = temp(t);
  const ancestor = join(root, "artifacts");
  symlinkSync(outside, ancestor, process.platform === "win32" ? "junction" : "dir");
  assert.ok(lstatSync(ancestor).isSymbolicLink());
  assert.throws(() => allocateNodeOutput(root), /real directories/);
});

function fixture(t) {
  const root = temp(t);
  mkdirSync(join(root, "server", "_libs"), { recursive: true });
  mkdirSync(join(root, "public", "assets"), { recursive: true });
  writeFileSync(join(root, "server", "index.mjs"), "export const middleware = () => {};");
  writeFileSync(
    join(root, "nitro.json"),
    JSON.stringify({
      preset: "node-middleware",
      serverEntry: "server/index.mjs",
      publicDir: "public",
    }),
  );
  for (const name of ["pglite-a.data", "pglite-b.wasm", "initdb-c.wasm"]) {
    writeFileSync(join(root, "public", "assets", name), "synthetic " + name);
  }
  return root;
}

const sourceRoot = fileURLToPath(new URL("../", import.meta.url));
test("artifact integrity covers entry, WASM pairs, notices and the exact file inventory", (t) => {
  const root = fixture(t);
  packageArtifact(sourceRoot, root);
  verifyArtifact(root);
  const entry = join(root, "server", "index.mjs");
  const original = readFileSync(entry);
  writeFileSync(entry, "tampered");
  assert.throws(() => verifyArtifact(root), /integrity/);
  writeFileSync(entry, original);
  const extra = join(root, "unlisted.txt");
  writeFileSync(extra, "extra");
  assert.throws(() => verifyArtifact(root), /integrity/);
  rmSync(extra);
  const wasm = join(root, "server", "_libs", "pglite.wasm");
  const bytes = readFileSync(wasm);
  rmSync(wasm);
  assert.throws(() => verifyArtifact(root), /integrity/);
  writeFileSync(wasm, bytes);
  verifyArtifact(root);
  if (process.platform === "win32") symlinkSync(temp(t), extra, "junction");
  else symlinkSync(entry, extra, "file");
  assert.ok(lstatSync(extra).isSymbolicLink());
  assert.throws(() => verifyArtifact(root), /integrity/);
});

test("the relocated runtime loads only the verified entry, even with URL characters in the path", (t) => {
  const built = fixture(t);
  // Deliberately omit the handler to stop before binding a socket.
  writeFileSync(
    join(built, "server", "index.mjs"),
    [
      'if (Object.hasOwn(process.env, "__CF_USER_TEXT_ENCODING")) throw new Error("unexpected preference");',
      'console.log("fixture loaded");',
    ].join("\n"),
  );
  packageArtifact(sourceRoot, built);
  const parent = temp(t);
  const moved = join(parent, "demo #1 %");
  renameSync(built, moved);
  const run = () =>
    spawnSync(process.execPath, [join(moved, "runtime.mjs")], {
      cwd: parent,
      env: {
        ...nodeEnvironment({
          SYSTEMROOT: process.env.SYSTEMROOT,
          WINDIR: process.env.WINDIR,
          TEMP: process.env.TEMP,
        }),
        [NODE_PORT_KEY]: "8081",
      },
      encoding: "utf8",
      timeout: 10000,
    });
  const valid = run();
  assert.equal(valid.error, undefined);
  assert.equal(valid.status, 1);
  assert.equal(valid.stdout.trim(), "fixture loaded", valid.stderr);
  assert.match(valid.stderr, /does not expose the guarded handler/);

  writeFileSync(join(moved, "server", "index.mjs"), 'console.log("unexpected execution");');
  const changed = run();
  assert.equal(changed.error, undefined);
  assert.equal(changed.status, 1);
  assert.equal(changed.stdout, "");
  assert.match(changed.stderr, /integrity check failed/);
});

test("packaging refuses ambiguous PGLite inputs and an existing destination", (t) => {
  const root = fixture(t);
  writeFileSync(join(root, "public", "assets", "pglite-other.wasm"), "synthetic");
  assert.throws(() => packageArtifact(sourceRoot, root), /integrity/);
  assert.equal(
    lstatSync(join(root, "server", "_libs", "pglite.data"), { throwIfNoEntry: false }),
    undefined,
  );
  rmSync(join(root, "public", "assets", "pglite-other.wasm"));
  writeFileSync(join(root, "server", "_libs", "pglite.data"), "sentinel");
  assert.throws(() => packageArtifact(sourceRoot, root));
  assert.equal(readFileSync(join(root, "server", "_libs", "pglite.data"), "utf8"), "sentinel");
});

const authority = "127.0.0.1:8080";
const origin = "http://" + authority;
function request(
  rawHeaders = ["Host", authority],
  method = "GET",
  url = "/api/health",
  socket = {},
) {
  return {
    rawHeaders,
    method,
    url,
    socket: { localAddress: "127.0.0.1", remoteAddress: "127.0.0.1", ...socket },
  };
}

test("request guard enforces raw Host, target, loopback, methods and Origin", () => {
  assert.equal(requestStatus(request(), 8080), 0);
  assert.equal(requestStatus(request(["Host", authority], "HEAD"), 8080), 0);
  assert.equal(requestStatus(request(["Host", authority, "Origin", origin], "POST"), 8080), 0);
  for (const headers of [
    [],
    ["Host", "localhost:8080"],
    ["Host", "127.0.0.1:8081"],
    ["Host", authority, "host", authority],
    ["Host", authority, "Origin", "null"],
    ["Host", authority, "Origin", "https://unrelated.example"],
    ["Host", authority, "Origin", origin, "Origin", origin],
    ["Host", authority, "Sec-Fetch-Site", "same-site"],
    ["Host", authority, "Sec-Fetch-Site", "cross-site"],
    ["Host", authority, "Sec-Fetch-Site", "same-origin", "Sec-Fetch-Site", "same-origin"],
    ...[
      "Forwarded",
      "X-Forwarded-Host",
      "X-Forwarded-Proto",
      "X-Forwarded-For",
      "X-Real-IP",
      "X-Grok-Identity",
    ].map((key) => ["Host", authority, key, "synthetic"]),
  ])
    assert.equal(requestStatus(request(headers), 8080), 403);
  assert.equal(requestStatus(request(["Host", authority], "POST"), 8080), 403);
  assert.equal(
    requestStatus(request(["Host", authority], "GET", "/", { remoteAddress: "192.0.2.1" }), 8080),
    403,
  );
  for (const target of [
    "*",
    "http://" + authority + "/",
    "//other.example/",
    "/\\other.example/",
  ]) {
    assert.equal(requestStatus(request(["Host", authority], "GET", target), 8080), 400);
  }
  for (const method of ["OPTIONS", "TRACE", "DELETE", "CONNECT"]) {
    assert.equal(requestStatus(request(["Host", authority], method), 8080), 405);
  }
  assert.equal(requestStatus(request(["Host", authority, "Upgrade", "websocket"]), 8080), 405);
});

test("final response commit retains additional CSP and cookies, overriding unsafe headers", () => {
  const saved = new Map([
    ["content-security-policy", "default-src 'none'"],
    ["access-control-allow-origin", "*"],
  ]);
  let sent;
  const response = {
    getHeader: (name) => saved.get(name),
    getHeaderNames: () => [...saved.keys()],
    removeHeader: (name) => saved.delete(name),
    writeHead(status, reason, headers) {
      sent = { status, reason, headers };
    },
  };
  protectResponse(response);
  response.writeHead(302, "Found", [
    "Set-Cookie",
    "a=1",
    "set-cookie",
    "b=2",
    "Content-Security-Policy",
    "script-src 'none'",
    "X-Content-Type-Options",
    "unsafe",
    "Access-Control-Allow-Origin",
    "*",
  ]);
  const actual = sent.headers;
  for (const [name, value] of Object.entries(LOCAL_HEADERS)) {
    assert.ok(
      actual.some(
        (entry, index) => index % 2 === 0 && entry === name && actual[index + 1] === value,
      ),
    );
  }
  assert.ok(actual.includes("default-src 'none'"));
  assert.ok(actual.includes("script-src 'none'"));
  assert.ok(actual.includes("a=1") && actual.includes("b=2"));
  assert.ok(!actual.includes("unsafe") && !actual.includes("*"));
  assert.equal(saved.size, 0);
});

test(
  "actual HTTP listener rejects missing and duplicate Host, with final headers",
  { timeout: 10000 },
  async (t) => {
    const reservation = createServer();
    await new Promise((resolve, reject) => {
      reservation.once("error", reject);
      reservation.listen(0, "127.0.0.1", resolve);
    });
    const port = reservation.address().port;
    await new Promise((resolve) => reservation.close(resolve));
    const server = guardedServer((_req, res) => {
      res.writeHead(200, {
        "Access-Control-Allow-Origin": "*",
        "X-Content-Type-Options": "unsafe",
      });
      res.end("synthetic");
    }, port);
    t.after(() => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", resolve);
    });
    const authority = "127.0.0.1:" + port;
    function raw(headers) {
      return new Promise((resolve, reject) => {
        let output = "";
        const socket = connect(port, "127.0.0.1", () => {
          socket.write(["GET / HTTP/1.1", ...headers, "Connection: close", "", ""].join("\r\n"));
        });
        socket.setTimeout(3000, () => {
          socket.destroy();
          reject(new Error("Timed out waiting for local HTTP test."));
        });
        socket.on("data", (data) => {
          output += data.toString();
        });
        socket.on("error", reject);
        socket.on("close", () => resolve(output.split("\r\n\r\n")[0]));
      });
    }
    for (const [headers, status] of [
      [["Host: " + authority], 200],
      [[], 403],
      [["Host: " + authority, "Host: " + authority], 403],
      [["Host: unrelated.example"], 403],
    ]) {
      const response = await raw(headers);
      assert.match(response, new RegExp("^HTTP/1.1 " + status + " "));
      assert.match(response, /content-security-policy: frame-ancestors 'self'/i);
      assert.match(response, /x-content-type-options: nosniff/i);
      assert.match(response, /referrer-policy: strict-origin-when-cross-origin/i);
      assert.doesNotMatch(response, /access-control-allow-origin:/i);
    }
  },
);
