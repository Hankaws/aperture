import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  cannotRun,
  copyProject,
  DEFAULT_IMAGE,
  dockerArgs,
  FALLBACK_IMAGE,
  isBusyRegistry,
  pullSandboxImage,
  type PullResult,
} from "./sandbox.ts";

test("the container has no network, no environment of the runner's, and read-only packages", () => {
  const args = dockerArgs({
    work: "/tmp/w",
    modules: "/repo/node_modules",
    script: "test",
    image: "node:22-slim",
    name: "aperture-bot-x",
    user: "1001:1001",
  });
  assert.deepEqual(args.slice(args.indexOf("--network"), args.indexOf("--network") + 2), [
    "--network",
    "none",
  ]);
  const env = args.flatMap((arg, i) => (args[i - 1] === "-e" ? [arg.split("=")[0]] : []));
  assert.deepEqual(env, ["CI", "HOME", "FORCE_COLOR", "NO_COLOR"]);
  assert.ok(args.includes("/repo/node_modules:/work/node_modules:ro"));
  assert.ok(args.includes("/tmp/w:/work"));
  assert.deepEqual(args.slice(-4), ["node:22-slim", "npm", "run", "test"]);
  assert.ok(!args.includes("--privileged"));
});

test("a run works on a copy without .git or node_modules, with the agent's files over it", () => {
  const dir = mkdtempSync(join(tmpdir(), "aperture-bot-copy-"));
  mkdirSync(join(dir, ".git"));
  mkdirSync(join(dir, "node_modules/x"), { recursive: true });
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, ".git/config"), "secret remote");
  writeFileSync(join(dir, "src/a.ts"), "old");
  writeFileSync(join(dir, "src/gone.ts"), "removed by the change");
  const work = copyProject(
    dir,
    new Map([
      ["src/a.ts", "new"],
      ["src/b.ts", "added"],
      ["src/gone.ts", null],
    ]),
  );
  assert.equal(readFileSync(join(work, "src/a.ts"), "utf8"), "new");
  assert.equal(readFileSync(join(work, "src/b.ts"), "utf8"), "added");
  assert.equal(existsSync(join(work, "src/gone.ts")), false);
  assert.equal(existsSync(join(work, ".git")), false);
  assert.equal(existsSync(join(work, "node_modules")), false);
  assert.equal(readFileSync(join(dir, "src/a.ts"), "utf8"), "old", "the checkout is untouched");
  assert.equal(existsSync(join(dir, "src/gone.ts")), true, "the checkout is untouched");
});

test(
  "a link in the copy leads to the copy's own file",
  { skip: process.platform === "win32" && "links need a right most people do not have on Windows" },
  () => {
    const dir = mkdtempSync(join(tmpdir(), "aperture-bot-copy-"));
    writeFileSync(join(dir, "real.txt"), "of the checkout");
    symlinkSync("real.txt", join(dir, "link.txt"));
    const work = copyProject(dir, null);
    assert.equal(readlinkSync(join(work, "link.txt")), "real.txt");
    writeFileSync(join(work, "link.txt"), "written by a test");
    assert.equal(readFileSync(join(work, "real.txt"), "utf8"), "written by a test");
    assert.equal(readFileSync(join(dir, "real.txt"), "utf8"), "of the checkout");
  },
);

test("a run says why it cannot start", () => {
  const dir = mkdtempSync(join(tmpdir(), "aperture-bot-pkg-"));
  assert.match(cannotRun(dir, "test", join(dir, "node_modules"))!, /no readable package\.json/);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { lint: "x" } }));
  assert.match(cannotRun(dir, "test", join(dir, "node_modules"))!, /no "test" script/);
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ scripts: { test: "x" }, devDependencies: { vitest: "1" } }),
  );
  assert.match(cannotRun(dir, "test", join(dir, "node_modules"))!, /npm ci --ignore-scripts/);
  mkdirSync(join(dir, "node_modules"));
  assert.equal(cannotRun(dir, "test", join(dir, "node_modules")), null);
});

// What Google's mirror said on two of this repository's CI runs, before any test ran.
const QUOTA =
  "Error response from daemon: error from registry: Quota exceeded for quota metric 'Requests per project in the US multi-region' and limit 'Requests per project in the US multi-region per minute' of service 'artifactregistry.googleapis.com' for consumer 'project_number:342927644502'.";
const NOT_FOUND =
  "Error response from daemon: manifest for example/missing:1 not found: manifest unknown";

/** A fake registry that answers each pull with the next of `answers`, recording what was asked. */
function registry(answers: PullResult[]) {
  const pulled: string[] = [];
  const waited: number[] = [];
  const deps = {
    pull: async (image: string) => {
      pulled.push(image);
      return answers.shift() ?? { code: 0, stderr: "" };
    },
    wait: async (ms: number) => {
      waited.push(ms);
    },
    log: () => undefined,
  };
  return { deps, pulled, waited };
}
const busy: PullResult = { code: 1, stderr: QUOTA };

test("a registry's quota or rate limit is worth waiting out; a missing image is not", () => {
  assert.ok(isBusyRegistry(QUOTA));
  assert.ok(isBusyRegistry("toomanyrequests: You have reached your pull rate limit."));
  assert.ok(isBusyRegistry("Get https://mirror.gcr.io/v2/: net/http: TLS handshake timeout"));
  assert.ok(!isBusyRegistry(NOT_FOUND));
  assert.ok(!isBusyRegistry("unauthorized: authentication required"));
});

test("a busy registry is tried again after a wait, and the image it gave is used", async () => {
  const { deps, pulled, waited } = registry([busy]);
  assert.equal(await pullSandboxImage(DEFAULT_IMAGE, deps), DEFAULT_IMAGE);
  assert.deepEqual(pulled, [DEFAULT_IMAGE, DEFAULT_IMAGE]);
  assert.deepEqual(waited, [20_000]);
});

test("when Google's mirror stays busy, the default image comes from Docker Hub", async () => {
  const { deps, pulled, waited } = registry([busy, busy, busy]);
  assert.equal(await pullSandboxImage(DEFAULT_IMAGE, deps), FALLBACK_IMAGE);
  assert.deepEqual(pulled, [DEFAULT_IMAGE, DEFAULT_IMAGE, DEFAULT_IMAGE, FALLBACK_IMAGE]);
  assert.deepEqual(waited, [20_000, 45_000]);
});

test("an image the project chose is never swapped for another", async () => {
  const { deps, pulled } = registry([busy, busy, busy]);
  await assert.rejects(
    pullSandboxImage("ghcr.io/acme/node-tests:3", deps),
    /^Error: the sandbox image ghcr\.io\/acme\/node-tests:3 could not be pulled: ghcr\.io\/acme\/node-tests:3: Error response from daemon: error from registry: Quota exceeded/,
  );
  assert.deepEqual(pulled, Array(3).fill("ghcr.io/acme/node-tests:3"));
});

test("a pull that cannot work is not repeated, and both answers are in the error", async () => {
  const { deps, pulled, waited } = registry([
    { code: 1, stderr: NOT_FOUND },
    { code: 1, stderr: "Error response from daemon: unauthorized: authentication required" },
  ]);
  await assert.rejects(
    pullSandboxImage(DEFAULT_IMAGE, deps),
    (error: Error) =>
      error.message.includes(`${DEFAULT_IMAGE}: ${NOT_FOUND}`) &&
      error.message.includes(`${FALLBACK_IMAGE}: Error response from daemon: unauthorized`),
  );
  assert.deepEqual(pulled, [DEFAULT_IMAGE, FALLBACK_IMAGE]);
  assert.deepEqual(waited, []);
});
