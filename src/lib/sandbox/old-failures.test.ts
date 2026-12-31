import assert from "node:assert/strict";
import { test } from "node:test";
import { askedFor, blameFor, failuresIn } from "./old-failures.ts";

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

test("each tool's failures are read by name", () => {
  assert.deepEqual(failuresIn(NODE), ["tests/a.test.mjs › adds", "tests/a.test.mjs › clears"]);
  assert.deepEqual(failuresIn(TAP), [
    "/work/tests/a.test.mjs › adds",
    "/work/tests/a.test.mjs › clears",
    "tests/b.test.mjs: Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/work/tests/missing.mjs'",
  ]);
  assert.deepEqual(failuresIn(VITEST), [
    "vt/b.test.js: Error: Cannot find module './missing.js' imported from /work/vt/b.test.js",
    "vt/a.test.js > adds",
    "vt/a.test.js > cart > clears",
  ]);
  assert.deepEqual(failuresIn(JEST), [
    "jt/b.test.js › Cannot find module './missing' from 'jt/b.test.js'",
    "jt/a.test.js › adds",
    "jt/a.test.js › cart › clears",
  ]);
  assert.deepEqual(failuresIn(MOCHA), ["adds", "cart › full › clears"]);
  const type = "src/a.ts: TS2322: Type 'string' is not assignable to type 'number'.";
  assert.deepEqual(failuresIn(TSC), [type, type]);
  assert.deepEqual(failuresIn(TSC.replaceAll(/\((\d+),(\d+)\):/g, ":$1:$2 -")), [type, type]);
  assert.deepEqual(failuresIn(ESLINT), [
    "/work/src/a.js: 'foo' is not defined no-undef",
    "/work/src/a.js: 'z' is assigned a value but never used no-unused-vars",
  ]);
});

const ALL = { NODE, TAP, VITEST, JEST, MOCHA, TSC, ESLINT };

test("the same failures without the edits are old, wherever they moved and however long they took", () => {
  for (const [tool, output] of Object.entries(ALL)) {
    const moved = output
      .replace(/(\d+)\.\d+ms/g, "$1.5ms")
      .replace(/:(\d+):(\d+)/g, ":9$1:$2")
      .replace(/\((\d+),/g, "(9$1,");
    assert.equal(blameFor(failed(moved), failed(output), []).kind, "old", tool);
  }
});

test("a check that passes without the edits is theirs to fix, whatever it prints", () => {
  assert.deepEqual(blameFor(failed("boom"), { text: "Run passed.", passed: true }, []), {
    kind: "new",
  });
});

test("a failure the edits brought is told from the ones that were there", () => {
  const more = NODE.replace("ℹ fail 2", "ℹ fail 3").concat(
    "\n\ntest at tests/a.test.mjs:9:1\n✖ removes (0.2ms)\n  Error: no",
  );
  assert.deepEqual(blameFor(failed(more), failed(NODE), []), {
    kind: "mixed",
    brought: ["tests/a.test.mjs › removes"],
    before: ["tests/a.test.mjs › adds", "tests/a.test.mjs › clears"],
  });
  // One more of the same error in the same file is one more.
  const again = `${TSC}\nsrc/a.ts(9,1): error TS2322: Type 'string' is not assignable to type 'number'.`;
  assert.equal(blameFor(failed(again), failed(TSC), []).kind, "mixed");
  // One less is not.
  assert.equal(blameFor(failed(TSC.split("\n")[0]!), failed(TSC), []).kind, "old");
});

test("a test file that no longer loads for another reason is a new failure", () => {
  for (const [output, was, now] of [
    [VITEST, "Cannot find module './missing.js'", "Unexpected token '}'"],
    [JEST, "Cannot find module './missing'", "Unexpected token '}'"],
    [TAP, "Error [ERR_MODULE_NOT_FOUND]: Cannot find module", "SyntaxError: Unexpected token"],
  ] as const)
    assert.equal(blameFor(failed(output.replace(was, now)), failed(output), []).kind, "mixed", now);
});

test("what no test is named for is not taken for old", () => {
  const unclear = (now: string, then = VITEST) =>
    assert.equal(blameFor(failed(now), failed(then), []).kind, "unclear", now.slice(-60));
  unclear(`${VITEST}\n⎯⎯⎯⎯ Unhandled Errors ⎯⎯⎯⎯\n\nError: socket closed`);
  unclear(`${VITEST}\nERROR: Coverage for lines (61%) does not meet global threshold (80%)`);
  unclear(VITEST.replace("Tests  2 failed", "Tests  3 failed"));
  unclear(`${VITEST}\nTypeError: x is not a function`);
});

test("output that was cut, or a run that was ended, proves nothing", () => {
  const cut = failed(`… 9000 earlier characters omitted …\n${NODE}`);
  assert.equal(blameFor(cut, failed(NODE), []).kind, "unclear");
  assert.equal(blameFor(failed(NODE, 137), failed(NODE, 137), []).kind, "unclear");
  // The whole log was kept: it is what counts.
  assert.equal(blameFor({ ...cut, full: failed(NODE).text }, failed(NODE), []).kind, "old");
});

test("a tool that names nothing has to say the same thing twice", () => {
  const says = (what: string, ms: number) => failed(`Checking…\n${what}\nDone in ${ms}ms`);
  assert.equal(
    blameFor(says("3 links are dead", 12), says("3 links are dead", 48), []).kind,
    "old",
  );
  assert.equal(
    blameFor(says("4 links are dead", 12), says("3 links are dead", 12), []).kind,
    "unclear",
  );
  // Only npm's own lines, with the path of a log that is new each time.
  assert.equal(blameFor(failed("npm error 1"), failed("npm error 1"), []).kind, "unclear");
});

test("an old failure in a test the edits rewrote is not vouched for", () => {
  const edit = (oldText: string, newText: string, path = "tests/a.test.mjs") => [
    { path, oldText, newText },
  ];
  const was = 'test("adds", () => equal(add(1, 1), 3));\ntest("other", () => {});';
  const kind = (edits: ReturnType<typeof edit>) => blameFor(failed(NODE), failed(NODE), edits).kind;
  assert.equal(kind(edit(was, was.replace("1, 1", "2, 2"))), "unclear");
  // Lines added around it leave it as it was; so does a change to the code it tests.
  assert.equal(kind(edit(was, `${was}\ntest("more", () => {});`)), "old");
  assert.equal(kind(edit("return a - b;", "return a + b;", "src/a.mjs")), "old");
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
