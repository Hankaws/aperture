import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { check } from "./main.ts";
import { annotationsFor, workflowCommands } from "./report.ts";
import { ACTION_USES, RUN_EXAMPLE } from "./run-example.ts";

/**
 * The line Node's test runner prints for a failing test depends on the Node version and on how the run
 * is started: `not ok 2 - name` (TAP, Node 22 in CI) or `✖ name (60.3ms)` (spec, Node 24, or under
 * `npm test`). The tool quotes whichever line it reads, so the page's example and this test compare
 * the failing test's name, not the reporter's decoration around it.
 */
function sameFailureLine(detail: string): string {
  return detail.replace(
    /(: )(?:not ok \d+ - |[✖✗×] )(.*?)(?: \(\d+(?:\.\d+)?ms\))?$/u,
    "$1<failing test> $2",
  );
}

/** The example's files. On Windows npm runs a script in cmd.exe, to which ' is no quote, so its test script has " there. */
function baseFiles(): Record<string, string> {
  const manifest = RUN_EXAMPLE.base["package.json"]!;
  if (process.platform !== "win32") return RUN_EXAMPLE.base;
  return { ...RUN_EXAMPLE.base, "package.json": manifest.replaceAll("'", '\\"') };
}

test("the run on /agent-check is what the tool prints today, tests and all", () => {
  const dir = mkdtempSync(join(tmpdir(), "agent-check-run-example-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  const write = (files: Record<string, string>) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
  };
  git("init", "-q", "-b", "main");
  git("config", "user.email", "example@example.com");
  git("config", "user.name", "Example");
  write(baseFiles());
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  git("checkout", "-q", "-b", "change");
  write(RUN_EXAMPLE.change);
  git("commit", "-q", "-am", "change");

  const result = check({
    cwd: dir,
    base: "main",
    runTests: true,
    testScript: "test",
    timeoutMs: 120_000,
    failOn: "red",
    baseline: "recompute",
    baselineDir: join(dir, ".aperture", "check-baseline"),
  });
  const update =
    "the tool prints something else now: update RUN_EXAMPLE in packages/agent-check/src/run-example.ts";
  assert.equal(result.text.split("\n")[0], RUN_EXAMPLE.headline, update);
  assert.deepEqual(
    result.rows.map((row) => ({
      status: row.status,
      label: row.label,
      detail: sameFailureLine(row.detail),
    })),
    RUN_EXAMPLE.rows.map((row) => ({ ...row, detail: sameFailureLine(row.detail) })),
    update,
  );
  assert.deepEqual(workflowCommands(annotationsFor(result.rows)), RUN_EXAMPLE.annotations, update);
});

test("the setup line on the site is the one in the action's README, and the page lists every input", () => {
  const readme = readFileSync(new URL("../action/README.md", import.meta.url), "utf8");
  assert.ok(
    readme.includes(`uses: ${ACTION_USES}`),
    `the action README should say "uses: ${ACTION_USES}"`,
  );
  const action = readFileSync(new URL("../action/action.yml", import.meta.url), "utf8");
  const inputs = action.split(/\noutputs:/)[0]!.split(/\ninputs:\n/)[1]!;
  const names = [...inputs.matchAll(/^ {2}([a-z-]+):$/gm)].map((match) => match[1]!);
  assert.ok(names.length >= 6, names.join(", "));
  const page = readFileSync(
    new URL("../../../src/components/bot/check-guide.tsx", import.meta.url),
    "utf8",
  );
  for (const name of names)
    assert.ok(
      page.includes(`"${name}"`),
      `src/components/bot/check-guide.tsx should list the input "${name}"`,
    );
});

test("the documented Agent Check workflow and repository PR check stay read-only", () => {
  const readme = readFileSync(new URL("../action/README.md", import.meta.url), "utf8");
  const examples = [...readme.matchAll(/```yaml\n([\s\S]*?)```/g)]
    .map((match) => match[1]!)
    .filter((example) => example.includes(`uses: ${ACTION_USES}`));
  assert(
    examples.some((example) => /^on:/m.test(example)),
    "the Action README has a full workflow example",
  );
  for (const example of examples) {
    if (/^on:/m.test(example)) {
      assert.match(example, /^on: pull_request$/m);
      assert.match(example, /permissions:\n {2}contents: read/);
      assert.match(example, /persist-credentials: false/);
      assert.match(example, /comment: false/);
    }
    assert.doesNotMatch(
      example,
      /pull-requests: write|contents: write|write-all|pull_request_target|workflow_run|github-token:|secrets\./,
    );
  }
  const ci = readFileSync(new URL("../../../.github/workflows/ci.yml", import.meta.url), "utf8");
  const own = /\n {2}agent-check:\n([\s\S]+?)(?=\n {2}[a-z-]+:\n)/.exec(ci)?.[1];
  assert(own);
  assert.match(own, /permissions:\n {6}contents: read/);
  assert.match(own, /persist-credentials: false/);
  assert.match(own, /comment: false/);
  assert.doesNotMatch(
    own,
    /pull-requests: write|contents: write|write-all|github-token:|secrets\./,
  );
});
