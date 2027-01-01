import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { askedFor, blameFor, comparableFailure, comparableScript } from "./old-failures.ts";

// Every sample below is what the tool printed (Node 22, Vitest 5, Jest, Mocha, tsc, ESLint), cut down.
const failed = (output: string, code = 1) => ({
  text: `Run failed at "test" with exit code ${code}.\n\n${output}`,
  passed: false,
});

const NODE = `✖ adds (1.408016ms)
▶ cart
  ✖ clears (0.455964ms)
  ✔ ok (0.09ms)
✖ cart (0.7ms)
ℹ tests 3
ℹ fail 2
ℹ duration_ms 140.674773

✖ failing tests:

test at tests/a.test.mjs:3:1
✖ adds (1.408016ms)
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:

  2 !== 3

test at tests/a.test.mjs:4:26
✖ clears (0.455964ms)
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:`;

const TAP = `TAP version 13
# Subtest: adds
not ok 1 - adds
  ---
  duration_ms: 1.179513
  type: 'test'
  location: '/work/tests/a.test.mjs:3:1'
  failureType: 'testCodeFailure'
  ...
# Subtest: cart
    # Subtest: clears
    not ok 1 - clears
      ---
      duration_ms: 0.34669
      type: 'test'
      location: '/work/tests/a.test.mjs:4:26'
      failureType: 'testCodeFailure'
      ...
    1..2
not ok 2 - cart
  ---
  duration_ms: 0.679975
  type: 'suite'
  location: '/work/tests/a.test.mjs:4:1'
  failureType: 'subtestsFailed'
  ...
# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/work/tests/missing.mjs'
# Subtest: tests/b.test.mjs
not ok 3 - tests/b.test.mjs
  ---
  duration_ms: 112.9
  type: 'test'
  location: '/work/tests/b.test.mjs:1:1'
  failureType: 'testCodeFailure'
  ...
# fail 3`;

const VITEST = ` ❯ vt/a.test.js (3 tests | 2 failed) 48ms
   × adds 30ms
     × clears 1ms

⎯⎯⎯⎯⎯⎯ Failed Suites 1 ⎯⎯⎯⎯⎯⎯⎯

 FAIL  vt/b.test.js [ vt/b.test.js ]
Error: Cannot find module './missing.js' imported from /work/vt/b.test.js
 ❯ vt/b.test.js:1:1

⎯⎯⎯⎯⎯⎯⎯ Failed Tests 2 ⎯⎯⎯⎯⎯⎯⎯

 FAIL  vt/a.test.js > adds
AssertionError: expected 2 to be 3 // Object.is equality

 FAIL  vt/a.test.js > cart > clears
AssertionError: expected 1 to be 2 // Object.is equality

 Test Files  2 failed (2)
      Tests  2 failed | 1 passed (3)
   Start at  22:09:38
   Duration  864ms (transform 50%, import 19%)`;

const JEST = `FAIL jt/b.test.js
  ● Test suite failed to run

    Cannot find module './missing' from 'jt/b.test.js'

FAIL jt/a.test.js
  ● Console

    console.log
      hi

  ● adds

    expect(received).toBe(expected) // Object.is equality

  ● cart › clears

    expect(received).toBe(expected) // Object.is equality

Test Suites: 2 failed, 2 total
Tests:       2 failed, 1 passed, 3 total
Time:        1.846 s`;

const MOCHA = `  1) adds
  cart
    ✔ ok
    full
      2) clears


  1 passing (15ms)
  2 failing

  1) adds:

      AssertionError [ERR_ASSERTION]: 2 == 3

  2) cart
       full
         clears:

      AssertionError [ERR_ASSERTION]: 1 == 2`;

const TSC = `src/a.ts(1,7): error TS2322: Type 'string' is not assignable to type 'number'.
src/a.ts(1,30): error TS2322: Type 'string' is not assignable to type 'number'.`;

const ESLINT = `
/work/src/a.js
  1:1  error  'foo' is not defined                    no-undef
  3:7  error  'z' is assigned a value but never used  no-unused-vars
  4:1  warning  Unexpected console statement           no-console

✖ 3 problems (2 errors, 1 warning)`;

// The samples above are abbreviated, incomplete or unsupported reporter output.
// None alone is proof of a stable failure.
const ALL = { NODE, TAP, VITEST, JEST, MOCHA, TSC, ESLINT };

test("incomplete and unsupported reports stay unclear even if identical", () => {
  for (const [tool, output] of Object.entries(ALL)) {
    assert.equal(blameFor(failed(output), failed(output), []).kind, "unclear", tool);
    assert.equal(comparableFailure(failed(output), "test"), false, tool);
  }
  const unknown = failed("Checking…\n3 links are dead\nDone in 12ms");
  assert.equal(blameFor(unknown, unknown, []).kind, "unclear");
});

/** Real Node 22 reporter output, generated offline from fixed artificial tests. */
function run(reporter: "tap" | "spec", actual = 2, other = false) {
  const source =
    `import { test } from 'node:test'; import assert from 'node:assert/strict';
` +
    `test('adds', () => assert.equal(${actual}, 3));
` +
    `test('clears', () => assert.equal(${other ? 1 : 2}, 2));`;
  const child = spawnSync(
    process.execPath,
    [`--test-reporter=${reporter}`, "--input-type=module", "--eval", source],
    {
      encoding: "utf8",
      env: { PATH: process.env.PATH, CI: "1" },
    },
  );
  assert.equal(child.status, 1);
  assert.equal(child.stderr, "");
  return failed(child.stdout.trimEnd());
}

for (const reporter of ["tap", "spec"] as const) {
  test(`${reporter}: complete assertion diagnostics establish old, changed cause and mixed`, () => {
    const before = run(reporter);
    const old = run(reporter);
    assert.equal(comparableFailure(old, "test"), true);
    assert.equal(blameFor(old, before, []).kind, "old");
    const changed = blameFor(run(reporter, 4), before, []);
    assert.equal(changed.kind, "mixed");
    if (changed.kind === "mixed") {
      assert.match(changed.brought[0]!, /adds$/);
      assert.deepEqual(changed.before, []);
    }
    const mixed = blameFor(run(reporter, 2, true), before, []);
    assert.equal(mixed.kind, "mixed");
    if (mixed.kind === "mixed") {
      assert.match(mixed.brought[0]!, /clears$/);
      assert.match(mixed.before[0]!, /adds$/);
    }
    assert.equal(blameFor(before, run(reporter, 2, true), []).kind, "old");
  });
}

test("a check that passes without the edits is theirs to fix", () => {
  assert.deepEqual(blameFor(failed("boom"), { text: "Run passed.", passed: true }, []), {
    kind: "new",
  });
});

test("clipped, long, truncated, interrupted, extra, and duplicate evidence remains unclear", () => {
  for (const reporter of ["tap", "spec"] as const) {
    const old = run(reporter);
    const kind = (text: string) => blameFor({ text }, old, []).kind;
    for (const code of [2, 124, 130, 137, 143])
      assert.equal(kind(old.text.replace("exit code 1.", `exit code ${code}.`)), "unclear");
    assert.equal(
      kind(old.text.replace("exit code 1.", "exit code 1.").replace('at "test"', 'at "install"')),
      "unclear",
    );
    assert.equal(kind(old.text.replace("adds", "x".repeat(2001))), "unclear");
    assert.equal(kind(old.text.slice(0, -40)), "unclear");
    assert.equal(kind(`… 8000 earlier characters omitted …\n${old.text}`), "unclear");
    assert.equal(kind(`${old.text}\nUnhandled Error: socket closed`), "unclear");
    const clipped = { text: `… 8000 earlier characters omitted …\n${old.text}`, full: old.text };
    assert.equal(blameFor(clipped, old, []).kind, "old");
    const both = run(reporter, 2, true);
    const duplicate = both.text.replaceAll("clears", "adds");
    assert.equal(
      blameFor({ text: duplicate }, { text: duplicate, passed: false }, []).kind,
      "unclear",
    );
  }
});

test("changing test/config/script/manifest/lock files precludes comparison, even append-only", () => {
  const old = run("tap");
  for (const path of [
    "tests/a.test.mjs",
    "src/a.test.ts",
    "src/test-utils.ts",
    "src/config.ts",
    "src/hooks/setup.ts",
    "scripts/test.mjs",
    "package.json",
    "package-lock.json",
    "vitest.config.ts",
    ".npmrc",
  ]) {
    for (const newText of ["", "old\nadded", "changed"])
      assert.equal(blameFor(old, old, [{ path, oldText: "old", newText }]).kind, "unclear", path);
  }
  assert.equal(
    blameFor(old, old, [{ path: "src/add.ts", oldText: "old", newText: "new" }]).kind,
    "old",
  );
});

test("an old failure is the agent's to fix when the task is about it", () => {
  const old = [
    "tests/tasks.test.ts › POST /tasks › rejects a title over 80 characters",
    "returns 404 for an unknown id",
  ];
  for (const task of [
    "Fix the failing test in cart.test.ts",
    "make CI green again",
    "npm run lint is broken, please repair it",
    "The type check fails",
    // Aperture Bot's second round, whose files already hold what the first one wrote.
    "Aperture Agent Check ran on your change and found problems. Fix them, then run the tests again.",
  ])
    assert.deepEqual(askedFor(task, old), old, task);
  // Written first, the test says what the task is.
  assert.deepEqual(askedFor("Reject titles longer than 80 characters", old), [old[0]]);
  for (const task of [
    "Add a delete button",
    "Add DELETE /tasks/:id. It answers 404 when there is no such task.",
    "Write a test for clear()",
    "Trim the title",
  ])
    assert.deepEqual(askedFor(task, old), [], task);
});

test("only direct Node tests without hooks or arbitrary script commands can compare", () => {
  const allows = (body: string, extra = {}) =>
    comparableScript(body, JSON.stringify({ scripts: { test: body, ...extra } }), "test");
  for (const body of [
    "node --test",
    'node --experimental-strip-types --test "src/**/*.test.ts" "scripts/**/*.test.mjs"',
    "node --test --test-reporter=spec tests/cart.test.mjs",
  ])
    assert.equal(allows(body), true, body);
  for (const body of [
    "npm run test:unit",
    "node --test src/shop.ts",
    "node --test; exit 1",
    "node --test --require ./src/config.js",
    "node --test && curl https://example.test",
    "node --test > output.log",
    "vitest run",
  ])
    assert.equal(allows(body), false, body);
  assert.equal(allows("node --test", { pretest: "node src/setup.js" }), false);
  assert.equal(allows("node --test", { posttest: "node src/cleanup.js" }), false);
});

test("matching names with shifted source locations are not accepted as proof", () => {
  for (const reporter of ["tap", "spec"] as const) {
    const old = run(reporter);
    const shifted = { ...old, text: old.text.replace(/(\[eval1\]:)2:/g, "$199:") };
    assert.notEqual(shifted.text, old.text);
    assert.notEqual(blameFor(shifted, old, []).kind, "old");
  }
});

test("real nested Node suites retain the leaf assertion and reject an extra suite failure", () => {
  for (const reporter of ["tap", "spec"] as const) {
    const suite =
      `import { describe, test } from 'node:test'; import assert from 'node:assert/strict';
` +
      `describe('cart', () => { test('clears', () => assert.equal(1, 2)); test('passes', () => {}); });`;
    const child = spawnSync(
      process.execPath,
      [`--test-reporter=${reporter}`, "--input-type=module", "--eval", suite],
      { encoding: "utf8", env: { PATH: process.env.PATH, CI: "1" } },
    );
    assert.equal(child.status, 1);
    assert.equal(child.stderr, "");
    const old = failed(child.stdout.trimEnd());
    const result = blameFor(old, old, []);
    assert.equal(result.kind, "old", reporter);
    if (result.kind === "old") {
      assert.equal(result.failures.length, 1);
      assert.match(result.failures[0]!, /clears$/);
    }
    const extra = old.text.replace(
      reporter === "tap" ? "# suites 1" : "ℹ suites 1",
      reporter === "tap" ? "# suites 2" : "ℹ suites 2",
    );
    assert.equal(blameFor({ text: extra }, old, []).kind, "unclear");
  }
});

test("an interruption or installation failure can never be old even if both reports agree", () => {
  const normal = run("tap");
  for (const text of [
    normal.text.replace('at "test"', 'at "install"'),
    normal.text.replace("exit code 1.", "exit code 130."),
  ]) {
    const stopped = { text, passed: false };
    assert.equal(comparableFailure(stopped, "test"), false);
    assert.equal(blameFor(stopped, stopped, []).kind, "unclear");
  }
});

test("object inspection and incomplete scalar fields never certify old diagnostics", () => {
  for (const reporter of ["tap", "spec"] as const) {
    const source = `import {test} from 'node:test'; import assert from 'node:assert/strict'; test('nested', () => assert.deepEqual({a:{b:{c:{d:{e:1}}}}}, {a:{b:{c:{d:{e:2}}}}}));`;
    const child = spawnSync(
      process.execPath,
      [`--test-reporter=${reporter}`, "--input-type=module", "--eval", source],
      { encoding: "utf8", env: { PATH: process.env.PATH, CI: "1" } },
    );
    assert.equal(child.status, 1);
    const object = failed(child.stdout.trimEnd());
    assert.equal(blameFor(object, object, []).kind, "unclear");
    const old = run(reporter);
    const removed = { ...old, text: old.text.replace(/^ +actual: .+\n/m, "") };
    assert.equal(blameFor(removed, removed, []).kind, "unclear");
  }
});

test("explicit short fix requests match a meaningful test or file term, not generic words", () => {
  const old = [
    "tests/auth.test.ts › login",
    "tests/auth.test.ts › rejects invalid password",
    "tests/cart.test.ts › fixes an error",
  ];
  assert.deepEqual(askedFor("Fix login", old), [old[0]]);
  assert.deepEqual(askedFor("Repair password", old), [old[1]]);
  assert.deepEqual(askedFor("Fix auth", old), old.slice(0, 2));
  assert.deepEqual(askedFor("Fix checkout error", old), []);
  assert.deepEqual(askedFor("Fix the price", old), []);
});

test("actual Node unnamed and nested anonymous test records cannot be certified pre-existing", () => {
  for (const reporter of ["tap", "spec"] as const) {
    for (const code of [
      "test(() => assert.equal(1,2));",
      "describe('suite', () => { test(() => assert.equal(1,2)); });",
      "describe(() => { test('named leaf', () => assert.equal(1,2)); });",
    ]) {
      const source = `import { test, describe } from 'node:test'; import assert from 'node:assert/strict'; ${code}`;
      const child = spawnSync(
        process.execPath,
        [`--test-reporter=${reporter}`, "--input-type=module", "--eval", source],
        { encoding: "utf8", env: { PATH: process.env.PATH, CI: "1" } },
      );
      assert.equal(child.status, 1);
      assert.match(child.stdout, /<anonymous>/);
      const failure = failed(child.stdout.trimEnd());
      assert.equal(comparableFailure(failure, "test"), false);
      assert.equal(blameFor(failure, failure, []).kind, "unclear");
    }
  }
});
