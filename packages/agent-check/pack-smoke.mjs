#!/usr/bin/env node
// Builds the package, packs it, installs the tarball in a throwaway folder,
// and runs the published bin: --help, check --json on a broken and a correct
// change, and the Claude hook adapter. Does not publish.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyBundleLicenses } from "./bundle-licenses.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const failures = [];
const check = (ok, what) => {
  console.log(`${ok ? "✓" : "✗"} ${what}`);
  if (!ok) failures.push(what);
};

/**
 * npm and an installed bin are `.cmd` files on Windows, which only a shell can start. Only a path
 * is quoted there: in quotes, a `.cmd` found through PATH takes the current folder for its own.
 */
function start(command, args, options) {
  if (process.platform !== "win32") return spawnSync(command, args, options);
  const words = [command, ...args].map((word) => (/^[\w.-]+$/.test(word) ? word : `"${word}"`));
  return spawnSync(words.join(" "), { ...options, shell: true });
}

execFileSync(process.execPath, [join(here, "build.mjs")], { cwd: here, stdio: "inherit" });

const packDir = mkdtempSync(join(tmpdir(), "agent-check-pack-"));
start("npm", ["pack", "--pack-destination", packDir], { cwd: here, stdio: "inherit" });
const packed = readdirSync(packDir).filter((name) => name.endsWith(".tgz"));
check(packed.length === 1, `npm pack wrote one tarball in ${packDir}`);
const tarball = join(packDir, packed[0] ?? "");
check(/aperture-agent-check-1\.\d+\.\d+\.tgz$/.test(packed[0] ?? ""), `packed ${tarball}`);

// prepack already rebuilt; confirm the tarball lists the bin, the libs and the hooks.
// By its name, from its folder: to some tars, `C:` in a path names another computer.
const listing = execFileSync("tar", ["-tzf", packed[0] ?? ""], { cwd: packDir, encoding: "utf8" });
for (const path of [
  "package/package.json",
  "package/dist/index.cjs",
  "package/dist/lib/lib.d.ts",
  "package/dist/ts6/typescript.cjs",
  "package/dist/lib6/lib.d.ts",
  "package/dist/LICENSE",
  "package/dist/THIRD_PARTY_NOTICES.md",
  "package/dist/licenses/manifest.json",
  "package/README.md",
  "package/LICENSE",
  "package/hooks/claude/settings.json",
  "package/hooks/cursor/hooks.json",
  "package/hooks/codex/hooks.json",
  "package/hooks/copilot/aperture-agent-check.json",
  "package/hooks/README.md",
]) {
  check(listing.split(/\r?\n/).includes(path), `tarball has ${path}`);
}

const install = mkdtempSync(join(tmpdir(), "agent-check-install-"));
writeFileSync(join(install, "package.json"), JSON.stringify({ name: "pack-smoke", private: true }));
start("npm", ["install", "--no-fund", "--no-audit", tarball], { cwd: install, stdio: "inherit" });
const bin = join(install, "node_modules", ".bin", "aperture-agent-check");
const notices = verifyBundleLicenses({
  root,
  dist: join(install, "node_modules", "aperture-agent-check", "dist"),
  kind: "agent-check",
});
for (const row of notices.packages)
  for (const notice of row.notices)
    check(
      listing.split(/\r?\n/).includes(`package/dist/${notice.path}`),
      `tarball retains ${notice.path}`,
    );

function run(args, opts = {}) {
  return start(bin, args, {
    encoding: "utf8",
    cwd: opts.cwd ?? root,
    input: opts.input,
    env: { ...process.env, PATH: process.env.PATH },
  });
}

const help = run(["--help"]);
check(help.status === 0, "packed bin --help exits 0");
check(/npx aperture-agent-check check/.test(help.stdout), "packed bin --help shows check usage");
check(/Exit codes:/.test(help.stdout), "packed bin --help shows exit codes");

function repo(change) {
  const dir = mkdtempSync(join(tmpdir(), "agent-check-pack-repo-"));
  const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  const write = (files) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
  };
  git("init", "-q", "-b", "main");
  git("config", "user.email", "smoke@example.com");
  git("config", "user.name", "Smoke");
  write({
    "package.json": JSON.stringify({
      name: "smoke",
      private: true,
      scripts: { test: "node test.js" },
    }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, module: "ESNext", moduleResolution: "bundler" },
    }),
    "src/price.ts":
      "export function formatPrice(cents: number): string {\n  return String(cents);\n}\n",
    "src/cart.ts":
      'import { formatPrice } from "./price";\n\nexport const label = formatPrice(100);\n',
    "test.js": 'console.log("ok");\n',
  });
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  git("checkout", "-q", "-b", "change");
  write(change);
  git("add", "-A");
  git("commit", "-q", "-m", "change");
  return dir;
}

const broken = repo({
  "src/cart.ts":
    'import { formatPrice } from "./prices";\n\nexport const label = formatPrice(1);\n',
});
const red = run(["check", "--cwd", broken, "--base", "main", "--no-tests", "--json"]);
check(red.status === 1, "packed bin check --json exits 1 on a red change");
let payload;
try {
  payload = JSON.parse(red.stdout);
} catch {
  payload = null;
}
check(payload?.verdict === "red" && payload?.exitCode === 1, "packed bin --json verdict is red");

const hook = run(["hook", "--adapter", "claude", "--cwd", broken, "--base", "main", "--no-tests"], {
  input: "{}",
});
check(hook.status === 2, "packed Claude hook exits 2 on red");
check(
  /Fix every red check before you finish/.test(hook.stderr),
  "packed Claude hook writes findings to stderr",
);

const again = run(
  ["hook", "--adapter", "claude", "--cwd", broken, "--base", "main", "--no-tests"],
  { input: JSON.stringify({ stop_hook_active: true }) },
);
check(again.status === 0, "packed Claude hook lets the agent stop the second time");
check(again.stderr === "" && again.stdout === "", "packed Claude hook is silent the second time");

// The package is an ES module, while its separately shipped TypeScript 6 compiler is CommonJS.
for (const version of ["6.0.3", "7.0.2"]) {
  const manifest = JSON.stringify({
    name: "smoke",
    private: true,
    scripts: { test: "node test.js" },
    devDependencies: { typescript: version },
  });
  for (const [label, text, expected] of [
    [
      "clear",
      "export function formatPrice(cents: number): string {\n  return String(cents + 1);\n}\n",
      "clear",
    ],
    ["red", "export function formatPrice(cents: number): string {\n  return cents;\n}\n", "red"],
  ]) {
    const dir = repo({ "package.json": manifest, "src/price.ts": text });
    const result = run(["check", "--cwd", dir, "--base", "main", "--no-tests", "--json"]);
    let checked;
    try {
      checked = JSON.parse(result.stdout);
    } catch {
      checked = null;
    }
    check(
      result.status === (expected === "red" ? 1 : 0) &&
        checked?.verdict === expected &&
        (expected !== "red" || String(result.stdout).includes("TS2322")),
      `packed bin checks a ${label} change on TypeScript ${version} (exit ${result.status})`,
    );
    if (checked?.verdict !== expected) console.error(result.stdout, result.stderr);
    rmSync(dir, { recursive: true, force: true });
  }
}

const fine = repo({
  "src/cart.ts":
    'import { formatPrice } from "./price";\n\nexport const label = formatPrice(250);\n',
});
const clear = run(["check", "--cwd", fine, "--base", "main", "--no-tests", "--json"]);
check(clear.status === 0, "packed bin check --json exits 0 on a clear change");
check(JSON.parse(clear.stdout).verdict === "clear", "packed bin --json verdict is clear");

rmSync(packDir, { recursive: true, force: true });
rmSync(install, { recursive: true, force: true });

if (failures.length > 0) {
  console.error(`pack-smoke failed:\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log("pack-smoke ok");
