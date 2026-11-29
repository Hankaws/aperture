import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { TestCommands, type Detected } from "./detect.ts";

function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "agent-check-detect-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

const everything = () => true;
const only =
  (...bins: string[]) =>
  (bin: string) =>
    bins.includes(bin);
const command = (found: Detected) => (found.kind === "command" ? found.command : found.kind);
const pkg = (more: object) => JSON.stringify({ name: "p", private: true, ...more });

test("a root test script stays npm run test with npm, and uses the package manager the project has", () => {
  const scripts = { scripts: { test: "vitest run" } };
  assert.deepEqual(
    TestCommands.detect(project({ "package.json": pkg(scripts) }), "test", everything),
    {
      kind: "npm-script",
      script: "test",
    },
  );
  const pnpm = project({ "package.json": pkg(scripts), "pnpm-lock.yaml": "" });
  assert.equal(command(TestCommands.detect(pnpm, "test", everything)), "pnpm run test");
  const pinned = project({ "package.json": pkg({ ...scripts, packageManager: "yarn@4.1.0" }) });
  assert.equal(command(TestCommands.detect(pinned, "test", everything)), "yarn run test");
  // pnpm's lockfile on a runner without pnpm: npm runs the script, as before.
  assert.equal(TestCommands.detect(pnpm, "test", only("npm")).kind, "npm-script");
});

test("with no root script: turbo, nx, then workspaces, in that order", () => {
  const ws = { "package.json": pkg({ workspaces: ["packages/*"] }) };
  assert.equal(
    command(
      TestCommands.detect(
        project({ ...ws, "turbo.json": JSON.stringify({ tasks: { test: {} } }) }),
        "test",
        everything,
      ),
    ),
    "npx --no-install turbo run test",
  );
  // turbo fails on a task it does not know, so a turbo.json without one is passed over.
  assert.equal(
    command(
      TestCommands.detect(
        project({ ...ws, "turbo.json": JSON.stringify({ tasks: { build: {} } }) }),
        "test",
        everything,
      ),
    ),
    "npm run test --workspaces --if-present",
  );
  assert.equal(
    command(TestCommands.detect(project({ ...ws, "nx.json": "{}" }), "test", everything)),
    "npx --no-install nx run-many -t test",
  );
  assert.equal(
    command(
      TestCommands.detect(
        project({ "package.json": pkg({}), "pnpm-workspace.yaml": "packages: ['*']\n" }),
        "test",
        everything,
      ),
    ),
    "pnpm -r --if-present run test",
  );
});

test("then Python (uv, tox, pytest), Cargo and Go, each only when its tool is here", () => {
  assert.equal(
    command(
      TestCommands.detect(project({ "uv.lock": "", "pyproject.toml": "" }), "test", everything),
    ),
    "uv run pytest",
  );
  assert.equal(
    command(TestCommands.detect(project({ "tox.ini": "[tox]\n" }), "test", everything)),
    "tox",
  );
  assert.equal(
    command(
      TestCommands.detect(
        project({ "pyproject.toml": "[tool.pytest.ini_options]\n" }),
        "test",
        everything,
      ),
    ),
    "python3 -m pytest",
  );
  assert.equal(
    command(TestCommands.detect(project({ "Cargo.toml": "[workspace]\n" }), "test", everything)),
    "cargo test --workspace",
  );
  assert.equal(
    command(TestCommands.detect(project({ "go.mod": "module x\n" }), "test", everything)),
    "go test ./...",
  );
  const noCargo = TestCommands.detect(project({ "Cargo.toml": "" }), "test", only("npm"));
  assert.deepEqual(noCargo, {
    kind: "none",
    reason: "Cargo.toml asks for cargo, which is not on this runner.",
  });
  // A JS project's tests run for JS changes; a Go project's for .go files too.
  const go = TestCommands.detect(project({ "go.mod": "" }), "test", everything);
  assert.ok(go.kind === "command" && go.files?.test("cmd/main.go") && !go.files.test("README.md"));
});

test("nothing to run says why, and never passes", () => {
  const none = TestCommands.detect(
    project({ "package.json": pkg({ scripts: { build: "tsc" } }) }),
    "test",
    everything,
  );
  assert.deepEqual(none, {
    kind: "none",
    reason: 'package.json has no "test" script. Set "test-command" to run the tests another way.',
  });
});

test("a tool counts as here when PATH has it as a program, without running it", (t) => {
  if (process.platform === "win32") return t.skip("POSIX permissions");
  const bin = project({ "fake-go": "#!/bin/sh\nexit 1\n", "not-a-program": "" });
  chmodSync(join(bin, "fake-go"), 0o755);
  const path = process.env.PATH;
  process.env.PATH = bin;
  try {
    assert.equal(TestCommands.onPath("fake-go"), true);
    assert.equal(TestCommands.onPath("not-a-program"), false);
    assert.equal(TestCommands.onPath("missing"), false);
  } finally {
    process.env.PATH = path;
  }
});
