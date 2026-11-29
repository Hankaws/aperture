import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { jsonPayload, run, splitArgv, USAGE } from "./command.ts";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function repo(base: Record<string, string>, change: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "agent-check-cli-"));
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "test@example.com");
  git(dir, "config", "user.name", "Test");
  const write = (files: Record<string, string>) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
  };
  write(base);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  git(dir, "checkout", "-q", "-b", "pull-request");
  write(change);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "change");
  return dir;
}

const shop = {
  "tsconfig.json": JSON.stringify({
    compilerOptions: { strict: true, module: "ESNext", moduleResolution: "bundler" },
  }),
  "src/price.ts":
    "export function formatPrice(cents: number): string {\n  return String(cents);\n}\n",
  "src/cart.ts":
    'import { formatPrice } from "./price";\n\nexport const label = formatPrice(100);\n',
};

async function capture(
  argv: string[],
  env: NodeJS.ProcessEnv = {},
  stdin?: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const outWrite = process.stdout.write.bind(process.stdout);
  const errWrite = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
    stdout.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString());
    if (typeof rest[0] === "function") (rest[0] as () => void)();
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
    stderr.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString());
    if (typeof rest[0] === "function") (rest[0] as () => void)();
    return true;
  }) as typeof process.stderr.write;
  const log = console.log;
  console.log = (...args: unknown[]) => {
    stdout.push(`${args.map(String).join(" ")}\n`);
  };
  try {
    return { code: await run(argv, env, stdin), stdout: stdout.join(""), stderr: stderr.join("") };
  } finally {
    process.stdout.write = outWrite;
    process.stderr.write = errWrite;
    console.log = log;
  }
}

test("splitArgv takes a known command and leaves flags, and rejects an unknown one", () => {
  assert.deepEqual(splitArgv(["check", "--base", "main"]), {
    command: "check",
    rest: ["--base", "main"],
  });
  assert.deepEqual(splitArgv(["--base", "main"]), { command: "check", rest: ["--base", "main"] });
  assert.deepEqual(splitArgv(["hook", "--adapter", "claude"]), {
    command: "hook",
    rest: ["--adapter", "claude"],
  });
  assert.throws(() => splitArgv(["roast", "--base", "main"]), /Unknown command "roast"/);
});

test("--help and the help command print usage and exit 0", async () => {
  for (const argv of [["--help"], ["-h"], ["help"], ["check", "--help"]]) {
    const out = await capture(argv);
    assert.equal(out.code, 0, String(argv));
    assert.equal(out.stdout, USAGE.endsWith("\n") ? USAGE : `${USAGE}\n`);
  }
});

test("npx aperture-agent-check check --json reports a red working tree and a clear one", async () => {
  const broken = repo(shop, {
    "src/cart.ts":
      'import { formatPrice } from "./prices";\n\nexport const label = formatPrice(1);\n',
  });
  const red = await capture(["check", "--cwd", broken, "--base", "main", "--no-tests", "--json"]);
  assert.equal(red.code, 1);
  const payload = JSON.parse(red.stdout) as ReturnType<typeof jsonPayload>;
  assert.equal(payload.verdict, "red");
  assert.equal(payload.exitCode, 1);
  assert.ok(payload.rows.some((row) => row.id === "imports" && row.status === "fail"));
  assert.match(payload.text, /checks red/);
  assert.equal(red.stderr, "");

  const fine = repo(shop, {
    "src/cart.ts":
      'import { formatPrice } from "./price";\n\nexport const label = formatPrice(250);\n',
  });
  const clear = await capture(["check", "--cwd", fine, "--base", "main", "--no-tests", "--json"]);
  assert.equal(clear.code, 0);
  assert.equal(JSON.parse(clear.stdout).verdict, "clear");
});

test("an unknown command exits 2, and a missing base exits 2 as JSON when asked", async () => {
  const unknown = await capture(["nope"]);
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /Unknown command "nope"/);

  const empty = mkdtempSync(join(tmpdir(), "agent-check-empty-"));
  const missing = await capture(["check", "--cwd", empty, "--base", "main", "--json"]);
  assert.equal(missing.code, 2);
  const body = JSON.parse(missing.stdout) as { error: string; exitCode: number };
  assert.equal(body.exitCode, 2);
  assert.match(body.error, /Cannot find where main and this checkout meet|not a git/);
});

test("the Claude hook script sends the agent back once on red, then lets it stop", async () => {
  const dir = repo(shop, {
    "src/cart.ts":
      'import { formatPrice } from "./prices";\n\nexport const label = formatPrice(1);\n',
  });
  const first = await capture(
    ["hook", "--adapter", "claude", "--cwd", dir, "--base", "main", "--no-tests"],
    {},
    "{}",
  );
  assert.equal(first.code, 2);
  assert.match(first.stderr, /Fix every red check before you finish/);
  assert.match(first.stderr, /Imports resolve/);
  assert.equal(first.stdout, "");

  const second = await capture(
    ["hook", "--adapter", "claude", "--cwd", dir, "--base", "main", "--no-tests"],
    {},
    JSON.stringify({ hook_event_name: "Stop", stop_hook_active: true }),
  );
  assert.equal(second.code, 0);
  assert.equal(second.stdout, "");
  assert.equal(second.stderr, "");
});

test("hook --adapter is required, and Cursor prints followup_message on a completed turn", async () => {
  const missing = await capture(["hook", "--cwd", ".", "--no-tests"]);
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /--adapter/);

  const dir = repo(shop, {
    "src/cart.ts":
      'import { formatPrice } from "./prices";\n\nexport const label = formatPrice(1);\n',
  });
  const out = await capture(
    ["hook", "--adapter", "cursor", "--cwd", dir, "--base", "main", "--no-tests"],
    {},
    JSON.stringify({ status: "completed", loop_count: 0 }),
  );
  assert.equal(out.code, 0);
  const body = JSON.parse(out.stdout) as { followup_message: string };
  assert.match(body.followup_message, /Fix every red check/);
});
