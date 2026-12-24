import { test } from "node:test";
import assert from "node:assert/strict";
import { DEMO_FILES } from "../workspace/demo-repo.ts";
import { TAPES } from "../agent/replay.ts";
import { applySearchReplace } from "../agent/apply-edit.ts";
import { quickly } from "../test-helpers.ts";
import { buildBundle, resolveImport } from "./bundle.ts";
import { fileGlob, planBrowserRun } from "./plan.ts";
import { compareRuns } from "./compare.ts";
import { executeBundle as execute, type NodeRunDone as Done } from "./node-exec.ts";

async function run(files: Record<string, string>, script = "test"): Promise<Done> {
  const plan = planBrowserRun(files, script);
  assert.ok(plan.ok, plan.ok ? "" : plan.reason);
  const bundle = buildBundle(files, plan.entries, plan);
  assert.ok(bundle.ok, bundle.ok ? "" : bundle.reason);
  return execute(bundle.code);
}

function project(
  test: string,
  extra: Record<string, string> = {},
  command = "node --test",
): Record<string, string> {
  return {
    "package.json": JSON.stringify({ type: "module", scripts: { test: command } }),
    "src/math.ts": "export function add(a: number, b: number): number { return a + b; }\n",
    "src/math.test.ts": test,
    ...extra,
  };
}

const DEMO_BUGS = [
  "tests/store.test.ts › store starts page 0 at the first task",
  "tests/tasks.test.ts › GET /tasks/:id returns 404 for an unknown id",
  "tests/tasks.test.ts › POST /tasks rejects a title longer than 80 characters",
];

function withTape(files: Record<string, string>, id: string): Record<string, string> {
  const next = { ...files };
  for (const edit of TAPES.find((t) => t.id === id)!.edits) {
    const applied = applySearchReplace(next[edit.path]!, edit.search, edit.replace);
    assert.ok(applied.ok, `${id}: ${edit.path}`);
    next[edit.path] = applied.next;
  }
  return next;
}

test("the demo's Vitest suite fails exactly on its three known bugs", async () => {
  const done = await run(DEMO_FILES);
  assert.equal(done.passed, false);
  assert.equal(done.pass, 3, done.output);
  assert.equal(done.fail, 3);
  assert.deepEqual([...done.failures].sort(), [...DEMO_BUGS].sort());
  assert.match(
    done.output,
    /expected \[ "tsk_101", "tsk_102" \] to deeply equal \[ "tsk_100", "tsk_101" \]/,
  );
});

test("each recorded fix makes its own test pass and leaves the others failing as before", async () => {
  const before = await run(DEMO_FILES);
  const expected: Record<string, string> = {
    "list-off-by-one": "store starts page 0 at the first task",
    "get-task-404": "GET /tasks/:id returns 404 for an unknown id",
    "title-length": "POST /tasks rejects a title longer than 80 characters",
  };
  for (const [id, name] of Object.entries(expected)) {
    const after = await run(withTape(DEMO_FILES, id));
    assert.equal(after.fail, 2, `${id}\n${after.output}`);
    // Copied out of the vm's realm, so deepEqual compares values rather than Array prototypes.
    const detail = (d: Done) => ({
      passed: d.passed,
      detail: d.firstFailure ?? "",
      failures: [...d.failures],
    });
    assert.deepEqual(
      compareRuns(detail(after), detail(before)),
      { preexisting: true, fixed: [name] },
      id,
    );
  }
  const all = await run(
    withTape(withTape(withTape(DEMO_FILES, "list-off-by-one"), "get-task-404"), "title-length"),
  );
  assert.equal(all.passed, true, all.output);
  assert.equal(all.pass, 6);
});

test("node:test and node:assert/strict: passes, failures and the summary", async () => {
  const done = await run(
    project(`
import { test, describe, it } from "node:test";
import assert from "node:assert/strict";
import { add } from "./math.ts";

test("adds", () => { assert.equal(add(1, 2), 3); });
describe("math", () => {
  it("deep equal", () => { assert.deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }); });
  it("is wrong", () => { assert.equal(add(2, 2), 5); });
});
test("async", async () => { await new Promise((r) => setTimeout(r, 5)); assert.ok(true); });
test("skipped", { skip: true }, () => { throw new Error("never"); });
`),
  );
  assert.equal(done.passed, false);
  assert.equal(done.pass, 3);
  assert.equal(done.fail, 1);
  assert.match(done.output, /✖ is wrong/);
  assert.match(done.output, /Expected values to be strictly equal:\s+4 !== 5/);
  assert.match(done.output, /﹣ skipped # SKIP/);
  // The first failing test, named: a log line that mentions an error must not win.
  assert.equal(
    done.firstFailure,
    "is wrong: AssertionError: Expected values to be strictly equal:",
  );
});

test("a fully passing suite passes", async () => {
  const done = await run(
    project(`
import test from "node:test";
import * as assert from "node:assert";
import { add } from "./math.ts";
test("adds", (t) => {
  assert.strictEqual(add(2, 3), 5);
  assert.throws(() => { throw new TypeError("bad input"); }, TypeError);
  assert.throws(() => { throw new Error("bad input"); }, /bad/);
  assert.match("harbor", /arb/);
});
test("subtests", async (t) => {
  await t.test("one", () => assert.ok(1));
  await t.test("two", () => assert.notDeepStrictEqual([1], [2]));
});
await test("rejects", async () => { await assert.rejects(Promise.reject(new Error("nope")), { message: "nope" }); });
`),
  );
  assert.equal(done.passed, true, done.output);
  assert.equal(done.fail, 0);
  assert.equal(done.pass, 4);
});

test("a throw at the top level of a test file fails the run", async () => {
  const done = await run(project(`throw new RangeError("boom");`, {}, "node src/math.test.ts"));
  assert.equal(done.passed, false);
  assert.match(done.output, /RangeError: boom/);
});

test("process.exit and process.exitCode decide the result, as in Node", async () => {
  const exit1 = await run(
    project(
      `console.log("before"); process.exit(1); console.log("after");`,
      {},
      "node src/math.test.ts",
    ),
  );
  assert.equal(exit1.passed, false);
  assert.equal(exit1.exitCode, 1);
  assert.equal(exit1.firstFailure, "Exited with code 1.");
  assert.match(exit1.output, /before/);
  assert.doesNotMatch(exit1.output, /after/);
  const code2 = await run(project(`process.exitCode = 2;`, {}, "node src/math.test.ts"));
  assert.equal(code2.exitCode, 2);
  const exit0 = await run(project(`process.exit(0);`, {}, "node src/math.test.ts"));
  assert.equal(exit0.passed, true);
});

test("process.exit(0) cannot turn a run green by cutting tests off", async () => {
  const header = `import test from "node:test";\nimport assert from "node:assert/strict";\n`;
  // A top-level exit after the tests are queued: whatever it cut off counts against the run.
  const topLevel = await run(
    project(`${header}test("a", () => {});\ntest("b", () => {});\nprocess.exit(0);`),
  );
  assert.equal(topLevel.passed, false, topLevel.output);
  assert.ok(topLevel.failures.includes("src/math.test.ts › process.exit(0)"), topLevel.output);
  assert.match(
    topLevel.firstFailure ?? "",
    /^process\.exit\(0\) ended src\/math\.test\.ts before \d tests? ran\.$/,
  );
  // Exiting from inside a test is not passing it.
  const inside = await run(
    project(`${header}test("a", () => { process.exit(0); });\ntest("b", () => {});`),
  );
  assert.equal(inside.passed, false, inside.output);
  assert.equal(inside.fail, 2);
  // One file's exit ends that file, as its own process would; the next file still runs and fails.
  const nextFile = await run(
    project(`${header}test("a", () => {});`, {
      "src/b.test.ts": `${header}test("b", () => assert.equal(1, 2));`,
      "src/a.test.ts": `process.exit(0);`,
    }),
  );
  assert.equal(nextFile.passed, false, nextFile.output);
  assert.equal(nextFile.pass, 1);
  assert.equal(nextFile.fail, 1);
});

test("a run where every test was skipped is not a pass; one with some skipped still is", async () => {
  const header = `import test, { describe } from "node:test";\n`;
  const allSkipped = await run(
    project(
      `${header}test("a", { skip: true }, () => {});\ndescribe.skip("s", () => { test("b", () => {}); test("c", () => {}); });`,
    ),
  );
  assert.equal(allSkipped.passed, false, allSkipped.output);
  assert.equal(allSkipped.firstFailure, "Every test was skipped (3), so nothing was checked.");
  assert.deepEqual([...allSkipped.failures], ["src/math.test.ts › every test skipped"]);
  const some = await run(
    project(`${header}test("a", { skip: true }, () => {});\ntest("b", () => {});`),
  );
  assert.equal(some.passed, true, some.output);
});

test("an unhandled failure in a later tick still fails the run", async () => {
  const done = await run(
    project(
      `import test from "node:test";\ntest("late", async () => { await Promise.resolve(); throw new Error("late failure"); });`,
    ),
  );
  assert.equal(done.passed, false);
  assert.match(done.output, /late failure/);
});

test("imports: .js specifiers reach .ts files, index files, JSON, and cycles", async () => {
  const done = await run(
    project(
      `
import assert from "node:assert/strict";
import { a } from "./cycle/a.js";
import data from "./data.json";
import { twice } from "./lib";
assert.equal(a(), "a:b");
assert.equal(data.name, "harbor");
assert.equal(twice(2), 4);
`,
      {
        "src/cycle/a.ts": `import { b } from "./b.ts";\nexport function a() { return "a:" + b(); }\nexport const tag = "a";`,
        "src/cycle/b.ts": `import { tag } from "./a.ts";\nexport function b() { return tag === "a" ? "b" : "?"; }`,
        "src/data.json": `{ "name": "harbor" }`,
        "src/lib/index.ts": `export const twice = (n: number) => n * 2;`,
      },
      "node src/math.test.ts",
    ),
  );
  assert.equal(done.passed, true, done.output);
});

test("each test file gets a fresh module state, as separate Node processes would", async () => {
  const counter = `let n = 0;\nexport function next() { return ++n; }`;
  const check = `import assert from "node:assert/strict";\nimport { next } from "./counter.ts";\nassert.equal(next(), 1);`;
  const done = await run({
    "package.json": JSON.stringify({ scripts: { test: "node --test" } }),
    "src/counter.ts": counter,
    "src/a.test.ts": check,
    "src/b.test.ts": check,
  });
  assert.equal(done.passed, true, done.output);
});

test("what the browser cannot run is unsupported, not failed", () => {
  const http = buildBundle({ "t.ts": `import { createServer } from "node:http";\ncreateServer;` }, [
    "t.ts",
  ]);
  assert.deepEqual([http.ok, !http.ok && http.kind], [false, "unsupported"]);
  assert.match(!http.ok ? http.reason : "", /node:http, which needs a real Node/);
  const pkg = buildBundle({ "t.ts": `import { z } from "zod";\nz;` }, ["t.ts"]);
  assert.match(!pkg.ok ? pkg.reason : "", /package zod/);
  assert.equal(!pkg.ok && pkg.kind, "unsupported");
});

test("code that is wrong is broken, not unsupported", () => {
  const missing = buildBundle({ "t.ts": `import { x } from "./nope";\nx;` }, ["t.ts"]);
  assert.equal(!missing.ok && missing.kind, "broken");
  const syntax = buildBundle({ "t.ts": `const x = (1;` }, ["t.ts"]);
  assert.equal(!syntax.ok && syntax.kind, "broken");
  assert.match(!syntax.ok ? syntax.reason : "", /^t\.ts: /);
});

test("the demo's server entry needs a real Node; its tests do not", () => {
  const server = buildBundle(DEMO_FILES, ["src/index.ts"]);
  assert.equal(!server.ok && server.kind, "unsupported");
  const plan = planBrowserRun(DEMO_FILES);
  assert.ok(plan.ok);
  assert.equal(plan.framework, "vitest");
  assert.deepEqual(plan.entries, ["tests/store.test.ts", "tests/tasks.test.ts"]);
  const tests = buildBundle(DEMO_FILES, plan.entries, plan);
  assert.ok(tests.ok);
  assert.ok(
    tests.ok && !tests.modules.includes("src/index.ts"),
    "the tests never load the server entry",
  );
});

test("resolveImport: built-ins the runner has, and the ones it does not", () => {
  assert.deepEqual(resolveImport("a.ts", "node:assert/strict", {}), {
    kind: "builtin",
    name: "assert/strict",
  });
  assert.deepEqual(resolveImport("a.ts", "assert", {}), { kind: "builtin", name: "assert" });
  assert.equal(
    resolveImport("a.ts", "test", {}).kind,
    "missing",
    "bare 'test' is a package, not node:test",
  );
  assert.equal(resolveImport("a.ts", "fs", {}).kind, "missing");
});

test("planBrowserRun reads the script the way npm and Node would", () => {
  const files = {
    "src/a.test.ts": "",
    "src/b.spec.ts": "",
    "test/c.js": "",
    "tests/d.ts": "",
    "node_modules/x/x.test.js": "",
  };
  const plan = (command: string) =>
    planBrowserRun({ ...files, "package.json": JSON.stringify({ scripts: { test: command } }) });
  assert.deepEqual(plan("node --test"), {
    ok: true,
    script: "test",
    command: "node --test",
    entries: ["src/a.test.ts", "test/c.js"],
    framework: "node",
    options: {
      globals: false,
      namePattern: null,
      testTimeout: null,
      clearMocks: false,
      resetMocks: false,
      restoreMocks: false,
    },
  });
  assert.deepEqual(
    (plan("node --experimental-strip-types --test 'src/**/*.spec.ts'") as { entries: string[] })
      .entries,
    ["src/b.spec.ts"],
  );
  assert.deepEqual(
    (plan("NODE_ENV=test tsx tests/d.ts && node --test") as { entries: string[] }).entries,
    ["tests/d.ts", "src/a.test.ts", "test/c.js"],
  );
  assert.match(
    (plan("vitest run") as { reason: string }).reason,
    /runs vitest, which package\.json does not list as a dependency/,
  );
  assert.match(
    (plan("tsc --noEmit && node --test") as { reason: string }).reason,
    /runs tsc, which needs a real Node/,
  );
  assert.match((plan("node --inspect t.js") as { reason: string }).reason, /--inspect/);
  assert.match(
    (plan("node missing.ts") as { reason: string }).reason,
    /missing\.ts, which is not in the project/,
  );
  assert.match(
    (planBrowserRun({ "package.json": "{}" }) as { reason: string }).reason,
    /no "test" script/,
  );
});

test("patterns that take too long to pick the test files are said to, and hold nothing up", () => {
  const long = `src/${"a".repeat(60)}.test.ts`;
  const plan = (pkg: object, script = "jest") =>
    quickly(() =>
      planBrowserRun({
        "package.json": JSON.stringify({
          scripts: { test: script },
          devDependencies: { jest: "30.0.0" },
          ...pkg,
        }),
        [long]: "",
        "src/b.test.ts": "",
      }),
    );
  const reason = (result: ReturnType<typeof plan>) => (result.ok ? "" : result.reason);
  const slow = "^src/(?:a+)+$";
  assert.match(reason(plan({ jest: { testRegex: slow } })), /take too long to match/);
  assert.match(
    reason(plan({}, `jest --testPathIgnorePatterns '${slow}'`)),
    /take too long to match/,
  );
  // A pattern as people write them, on the same files.
  const fine = plan({ jest: { testRegex: "b\\.test\\.ts$" } });
  assert.deepEqual(fine.ok && fine.entries, ["src/b.test.ts"]);
});

test("fileGlob", () => {
  assert.ok(fileGlob("src/**/*.test.ts").test("src/a.test.ts"));
  assert.ok(fileGlob("src/**/*.test.ts").test("src/x/y/a.test.ts"));
  assert.ok(!fileGlob("src/*.test.ts").test("src/x/a.test.ts"));
  assert.ok(fileGlob("**/*.{js,ts}").test("a/b.ts"));
});
