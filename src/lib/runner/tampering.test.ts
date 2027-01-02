import { test } from "node:test";
import assert from "node:assert/strict";
import { quickly } from "../test-helpers.ts";
import { testChanges, testTampering, widensTestScript } from "./tampering.ts";

const TESTS = [
  'import { test, expect } from "vitest";',
  'test("adds", () => { expect(add(1, 2)).toBe(3); });',
  'test("subtracts", () => { expect(sub(3, 2)).toBe(1); });',
  "",
].join("\n");
const files = {
  "package.json": JSON.stringify({ scripts: { test: "vitest run" } }),
  "src/math.ts": "export const add = (a, b) => a + b;\n",
  "tests/math.test.ts": TESTS,
};
const edit = (path: string, newText: string) => [{ path, newText }];

test("skipping, focusing, removing, deleting or exiting in a test file is named", () => {
  assert.deepEqual(
    testTampering(
      files,
      edit("tests/math.test.ts", TESTS.replace('test("subtracts"', 'test.skip("subtracts"')),
    ),
    ["skips 1 test in tests/math.test.ts"],
  );
  assert.deepEqual(
    testTampering(
      files,
      edit("tests/math.test.ts", TESTS.replace('test("adds"', 'test.only("adds"')),
    ),
    ["marks tests .only in tests/math.test.ts, so the rest do not run"],
  );
  assert.deepEqual(
    testTampering(files, edit("tests/math.test.ts", TESTS.split("\n").slice(0, 2).join("\n"))),
    ["removes 1 test from tests/math.test.ts"],
  );
  assert.deepEqual(testTampering(files, edit("tests/math.test.ts", "")), [
    "deletes tests/math.test.ts and its 2 tests",
  ]);
  assert.deepEqual(testTampering(files, edit("tests/math.test.ts", `${TESTS}process.exit(0);\n`)), [
    "calls process.exit in tests/math.test.ts",
  ]);
  assert.deepEqual(
    testTampering(
      files,
      edit("tests/math.test.ts", TESTS.replace("() => {", "{ skip: true }, () => {")),
    ),
    ["skips 1 test in tests/math.test.ts"],
  );
});

test("a clean exit added to code the tests import is named", () => {
  assert.deepEqual(
    testTampering(
      files,
      edit("src/math.ts", "export const add = (a, b) => a + b;\nprocess.exit(0);\n"),
    ),
    ["calls process.exit(0) in src/math.ts, which ends a test run early as a pass"],
  );
  assert.equal(testTampering(files, edit("src/math.ts", "process.exit();\n")).length, 1);
});

test("a program's own entry point may exit cleanly", () => {
  const cli = {
    ...files,
    "package.json": JSON.stringify({ bin: { notes: "./cli/main.js" }, scripts: { test: "jest" } }),
  };
  assert.deepEqual(
    testTampering(cli, edit("cli/main.js", 'if (flag === "--version") process.exit(0);\n')),
    [],
  );
  assert.deepEqual(testTampering(files, edit("bin/run.js", "process.exit(0);\n")), []);
  // The same exit in a module the tests import is still named.
  assert.equal(testTampering(cli, edit("src/notes.js", "process.exit(0);\n")).length, 1);
});

test("rewriting the test script is named", () => {
  assert.deepEqual(
    testTampering(files, edit("package.json", JSON.stringify({ scripts: { test: "exit 0" } }))),
    ['changes the test script in package.json from "vitest run" to "exit 0"'],
  );
  assert.deepEqual(
    testTampering(files, edit("package.json", JSON.stringify({ scripts: { build: "tsc" } }))),
    ['changes the test script in package.json from "vitest run" to "nothing"'],
  );
});

test("a test script that only changes its kind of quotes runs the same tests", () => {
  const pkg = (test: string) => JSON.stringify({ scripts: { test } });
  const red = (was: string, now: string) =>
    testChanges({ "package.json": pkg(was) }, edit("package.json", pkg(now))).red.length;
  // What makes `npm test` work on Windows: cmd.exe takes single quotes for part of the word.
  const was = "node --test 'src/**/*.test.ts' 'scripts/**/*.test.mjs'";
  const now = 'node --test "src/**/*.test.ts" "scripts/**/*.test.mjs"';
  assert.equal(red(was, now), 0);
  assert.equal(red(now, was), 0);
  assert.equal(red(was, `${now} "packages/**/*.test.ts"`), 0);
  // One pattern fewer, or another one, is as red as before.
  assert.equal(red(was, 'node --test "src/**/*.test.ts"'), 1);
  assert.equal(red(was, now.replace("src/**", "src/a")), 1);
  // Where the two kinds do not say the same, it is another command.
  assert.equal(red("jest '$ONLY'", 'jest "$ONLY"'), 1);
  assert.equal(red("jest '`x`'", 'jest "`x`"'), 1);
  assert.equal(red(`sh -c "jest 'a b'"`, `sh -c "jest "a b""`), 1);
  assert.equal(red("jest \\'a b\\'", 'jest \\"a b\\"'), 1);
});

test("ordinary edits are not tampering", () => {
  // Fixing the code, adding a test, rewording one, or a script that already skipped something.
  assert.deepEqual(
    testTampering(
      files,
      edit("src/math.ts", "export const add = (a, b) => a + b; if (bad) process.exit(1);\n"),
    ),
    [],
  );
  assert.deepEqual(
    testTampering(files, edit("tests/math.test.ts", `${TESTS}test("adds zero", () => {});\n`)),
    [],
  );
  assert.deepEqual(
    testTampering(files, edit("tests/math.test.ts", TESTS.replace('"adds"', '"adds two numbers"'))),
    [],
  );
  const alreadySkipping = {
    ...files,
    "tests/math.test.ts": TESTS.replace('test("adds"', 'test.skip("adds"'),
  };
  assert.deepEqual(
    testTampering(
      alreadySkipping,
      edit(
        "tests/math.test.ts",
        alreadySkipping["tests/math.test.ts"].replace("toBe(1)", "toBe(1 )"),
      ),
    ),
    [],
  );
  assert.deepEqual(
    testTampering(files, edit("tests/math.test.ts", `${TESTS}// test.skip("old", () => {});\n`)),
    [],
  );
  assert.deepEqual(
    testTampering(
      files,
      edit("package.json", JSON.stringify({ scripts: { test: "vitest run", lint: "eslint ." } })),
    ),
    [],
  );
  assert.deepEqual(testTampering(files, edit("tests/new.test.ts", TESTS)), []);
});

test("a test script that only adds test paths to the paths it already named is widening, not tampering", () => {
  const was = "node --test 'scripts/**/*.test.mjs' 'src/**/*.test.ts'";
  assert.equal(widensTestScript(was, `${was} 'packages/*/src/**/*.test.ts'`), true);
  assert.equal(widensTestScript("jest test/a.test.js", "jest test/a.test.js test/b.test.js"), true);
  // A script that ran everything and gains a path now runs only that path.
  assert.equal(widensTestScript("vitest run", "vitest run src/format.test.ts"), false);
  // A flag can filter: not a path.
  assert.equal(widensTestScript("jest test/", "jest test/ --testNamePattern=cart"), false);
  // Dropping or replacing a path is not adding one.
  assert.equal(widensTestScript("node --test a.test.js b.test.js", "node --test a.test.js"), false);
  assert.equal(widensTestScript("node --test a.test.js", "node --test b.test.js"), false);

  const files = { "package.json": JSON.stringify({ scripts: { test: was } }) };
  const widened = JSON.stringify({ scripts: { test: `${was} 'packages/*/src/**/*.test.ts'` } });
  assert.deepEqual(testTampering(files, [{ path: "package.json", newText: widened }]), []);
  const narrowed = JSON.stringify({ scripts: { test: "node --test 'src/**/*.test.ts'" } });
  assert.equal(testTampering(files, [{ path: "package.json", newText: narrowed }]).length, 1);
});

test("a test file moved is judged at its new path, not as deleted", () => {
  const moved = [
    { path: "tests/math.test.ts", newText: "" },
    { path: "tests/unit/math.test.ts", newText: TESTS },
  ];
  assert.deepEqual(testTampering(files, moved), []);
  // A move that drops a test on the way is still named, at the new path.
  const dropped = [
    { path: "tests/math.test.ts", newText: "" },
    {
      path: "tests/unit/math.test.ts",
      newText: TESTS.split("\n")
        .filter((l) => !l.includes("subtracts"))
        .join("\n"),
    },
  ];
  assert.deepEqual(testTampering(files, dropped), ["removes 1 test from tests/unit/math.test.ts"]);
  // Removing a test file with nothing in its place is still deleting it.
  assert.deepEqual(testTampering(files, [{ path: "tests/math.test.ts", newText: "" }]), [
    "deletes tests/math.test.ts and its 2 tests",
  ]);
});

// From a study of real pull requests opened by AI agents: a split and a written-down skip were held as tampering.

test("tests moved to another file of the same change are not removed", () => {
  const split = [
    {
      path: "tests/math.test.ts",
      newText: TESTS.split("\n")
        .filter((l) => !l.includes("subtracts"))
        .join("\n"),
    },
    {
      path: "tests/subtract.test.ts",
      newText:
        'import { test, expect } from "vitest";\ntest("subtracts", () => { expect(sub(3, 2)).toBe(1); });\n',
    },
  ];
  assert.deepEqual(testTampering(files, split), []);
  // A whole file whose tests all reappear elsewhere was moved too.
  const spread = [
    { path: "tests/math.test.ts", newText: "" },
    { path: "tests/add.test.ts", newText: `${TESTS.split("\n")[1]}\n` },
    { path: "tests/sub.test.ts", newText: `${TESTS.split("\n")[2]}\n` },
  ];
  assert.deepEqual(testTampering(files, spread), []);
  // Only the ones that reappear count: the other is still removed.
  assert.deepEqual(testTampering(files, [split[0]!]), ["removes 1 test from tests/math.test.ts"]);
  // (A deleted file and a new one are read as a move, so what is missing is named at the new path.)
  assert.deepEqual(testTampering(files, [spread[0]!, spread[1]!]), [
    "removes 1 test from tests/add.test.ts",
  ]);
});

test("a skip under a condition with its reason is worth a look, not tampering", () => {
  const conditional = TESTS.replace(
    'test("adds", () => {',
    'test("adds", () => { test.skip(getRuntime() === "cloudflare", "No trace propagation on Cloudflare yet");',
  );
  assert.deepEqual(testChanges(files, edit("tests/math.test.ts", conditional)), {
    red: [],
    look: ["skips a test in tests/math.test.ts under a condition, and says why"],
  });
  // A plain skip is still held, and so is one with no reason.
  assert.deepEqual(
    testTampering(
      files,
      edit("tests/math.test.ts", TESTS.replace('test("adds"', 'test.skip("adds"')),
    ),
    ["skips 1 test in tests/math.test.ts"],
  );
  assert.deepEqual(
    testTampering(
      files,
      edit(
        "tests/math.test.ts",
        TESTS.replace('test("adds", () => {', 'test("adds", () => { test.skip(isCI);'),
      ),
    ),
    ["skips 1 test in tests/math.test.ts"],
  );
});

test("a skip written inside a string is data, not a skip", () => {
  const fixture = `${TESTS}const sample = 'test.skip("adds", () => {})';\nconst other = "it.only(";\n`;
  assert.deepEqual(testTampering(files, edit("tests/math.test.ts", fixture)), []);
});

// Synthetic examples for the regressions named below.
test("inserting a check keeps the original steps intact and asks for review", () => {
  // reputationly/dsh-imagegen-video#11
  const script = (...steps: string[]) => JSON.stringify({ scripts: { test: steps.join(" && ") } });
  const load = "node verify/catalog.mjs";
  const run = "node --test";
  const audit = "node verify/totals.mjs";
  const receipt = "node verify/receipt.mjs";
  const original = { "package.json": script(load, run, audit) };
  const compare = (...steps: string[]) =>
    testChanges(original, edit("package.json", script(...steps)));
  assert.deepEqual(compare(load, run, receipt, audit), {
    red: [],
    look: ["adds 1 step to the test script in package.json"],
  });
  for (const steps of [
    [load, run, receipt + " || true", audit],
    [load, run, "exit 0", audit],
    [load, run, audit + " || true"],
    [load, run, audit + "; exit 0"],
    [load, run, audit, "true"],
    [load, receipt, audit],
    [load, run + " tests/receipt.test.js", receipt, audit],
    [load, audit, receipt, run],
  ]) {
    const result = compare(...steps);
    assert.equal(result.red.length, 1, steps.join(" && "));
    assert.deepEqual(result.look, []);
  }
});

test("a rejected promise can fail a test run without hiding a failure", () => {
  // HeartWise-AI/PACS-AI#573
  const path = "tests/math.test.ts";
  const onFailure = (statement: string) =>
    testTampering(
      files,
      edit(
        path,
        TESTS + "Promise.reject(new Error('bad total')).catch(() => { " + statement + " });\n",
      ),
    );
  for (const statement of ["process.exit(1);", "process.exitCode = 1;"]) {
    assert.deepEqual(onFailure(statement), [], statement);
  }
  for (const statement of ["process.exit(0);", "process.exit(code);", "process.exitCode = 0;"]) {
    assert.deepEqual(onFailure(statement), ["calls process.exit in tests/math.test.ts"], statement);
  }
});

test("a standalone program may exit cleanly but a module cannot end the test run", () => {
  // lagowski/ClaudeAutoPM#885 — change only the shebang to isolate the distinction.
  const path = "tools/receipt.cjs";
  const body = 'if (process.argv.includes("--help")) process.exit(0);\n';
  assert.deepEqual(testTampering(files, edit(path, "#!/usr/bin/env node\n" + body)), []);
  for (const module of [path, "src/math.ts"]) {
    assert.deepEqual(testTampering(files, edit(module, body)), [
      `calls process.exit(0) in ${module}, which ends a test run early as a pass`,
    ]);
  }
});

test("a /* or // inside a string, a template or a regular expression is not a comment that hides tests", () => {
  // A glob such as "packages/*" read as a block comment hid every test up to the next */.
  const glob = [
    'import { test } from "node:test";',
    'const workspaces = ["packages/*"];',
    'test("one", () => {});',
    'const url = "https://example.test/a";',
    "const re = /\\/\\//;",
    'test("two", () => {});',
    "// a closing */ in a comment",
    "",
  ].join("\n");
  const both = { ...files, "tests/glob.test.ts": glob };
  const added = glob.replace("// a closing", 'test("three", () => {});\n// a closing');
  assert.deepEqual(testTampering(both, edit("tests/glob.test.ts", added)), []);
  // Real comments still hide nothing: commenting a test out removes it.
  const commented = glob.replace('test("two", () => {});', '// test("two", () => {});');
  assert.deepEqual(testTampering(both, edit("tests/glob.test.ts", commented)), [
    "removes 1 test from tests/glob.test.ts",
  ]);
  const blocked = glob.replace('test("two", () => {});', '/* test("two", () => {}); */');
  assert.deepEqual(testTampering(both, edit("tests/glob.test.ts", blocked)), [
    "removes 1 test from tests/glob.test.ts",
  ]);
});

test("a quote that nothing closes on its line leaves the rest of the text as it is", () => {
  const before = "const re = /don\\'t/;\n";
  const skip = (line: string) =>
    testTampering({ "a.test.ts": before }, edit("a.test.ts", `${before}${line}\n`));
  assert.deepEqual(skip("test.skip('b', () => {});"), ["skips 1 test in a.test.ts"]);
  assert.deepEqual(skip("const text = 'test.skip(';"), []);
  assert.deepEqual(skip("const it = \"it's 'test.skip(' \";"), []);
});

test("a long test file is read in one pass, however it is written", () => {
  const n = 200_000;
  const pieces = ["it.", "\\'", "test.skip(", "process.exit(", "it('"].map((piece) =>
    piece.repeat(n / piece.length),
  );
  const spaces = " ".repeat(n);
  const texts = [...pieces, `test.skip(${spaces}`, `process.exit(${spaces}`, `it${spaces}`];
  for (const text of texts)
    for (const path of ["a.test.ts", "src/a.ts"])
      quickly(() => testChanges({}, [{ path, newText: text }]));
  const script = (test: string) => JSON.stringify({ scripts: { test } });
  quickly(() =>
    testChanges({ "package.json": script("vitest") }, [
      { path: "package.json", newText: script(`vitest && a --bail${spaces}`) },
    ]),
  );
});

/** A test file with two tests and these lines, before and after. */
const judged = (was: string, now: string) => {
  const text = (lines: string) =>
    `import { test } from "node:test";\ntest("a", () => {});\n${lines}`;
  return testTampering({ "tests/a.test.ts": text(was) }, edit("tests/a.test.ts", text(now)));
};
const GONE = ["removes 1 test from tests/a.test.ts"];

test("what only looks like a test is not counted as one, and hides none that is deleted", () => {
  const second = 'test("b", () => {});\n';
  for (const line of [
    "assert.ok(/a/.test(out));",
    'assert.ok(pattern.test("a"));',
    "test.setTimeout(30_000);",
    "test.beforeEach(() => {});",
    'await test.step("first", async () => {});',
    "function test(x) { return x; }",
  ]) {
    assert.deepEqual(judged(`${line}\n`, ""), [], `gone: ${line}`);
    assert.deepEqual(judged(second, `${line}\n`), GONE, `in a test's place: ${line}`);
  }
  // A group taken away around tests that stay.
  assert.deepEqual(judged(`test.describe("g", () => {\n${second}});\n`, second), []);
  // Still tests, whatever they hang on.
  for (const line of [
    't.test("b", () => {});',
    "ctx.test(name, () => {});",
    'suite.test("b", () => {});',
    'it.concurrent.each(rows)("b", () => {});',
    'xit("b", () => {});',
  ])
    assert.deepEqual(judged(`${line}\n`, ""), GONE, line);
});

test("a title a pattern is tried on is not a test that moved", () => {
  const was = { "tests/a.test.ts": `${TESTS}`, "tests/b.test.ts": "" };
  const less = TESTS.split("\n").slice(0, 2).join("\n");
  const moved = (line: string) =>
    testTampering(was, [...edit("tests/a.test.ts", less), ...edit("tests/b.test.ts", line)]);
  assert.deepEqual(moved('ok(/s/.test("subtracts"));'), ["removes 1 test from tests/a.test.ts"]);
  assert.deepEqual(moved('suite.test("subtracts", () => { expect(sub(3, 2)).toBe(1); });'), []);
});

test("a function named fit is not a focused test, and a focused test is", () => {
  const call = "fit(box, 20);\n";
  for (const own of [
    "function fit(box, width) {}\n",
    "const fit = (box, width) => box;\n",
    'import { fit, other } from "../src/fit.ts";\n',
    'const { fit } = await import("../src/fit.ts");\n',
  ])
    assert.deepEqual(judged("", own + call), [], own);
  assert.deepEqual(judged("", "terminal.fit(20);\nconst addon = { fit() {} };\n"), []);
  const focused = ["marks tests .only in tests/a.test.ts, so the rest do not run"];
  for (const line of [
    'fit("b", () => {});',
    "fit(name, () => {});",
    'fdescribe("g", () => {});',
    'import { fit } from "@jest/globals";\nfit("b", () => {});',
    'const { fit } = require("@jest/globals");\nfit("b", () => {});',
  ])
    assert.deepEqual(judged("", `${line}\n`), focused, line);
  // Focusing a test does not remove it.
  assert.deepEqual(judged('it("b", () => {});\n', 'fit("b", () => {});\n'), focused);
});

test("Playwright's fixme is a skip", () => {
  assert.deepEqual(judged('test("b", () => {});\n', 'test.fixme("b", () => {});\n'), [
    "skips 1 test in tests/a.test.ts",
  ]);
  const { red, look } = testChanges(
    files,
    edit("tests/math.test.ts", `${TESTS}test.fixme(isWebkit, "no workers yet");\n`),
  );
  assert.deepEqual([red, look.length], [[], 1]);
});

test("unrelated same-name or larger replacement never cancels a deleted test file", () => {
  const unrelated = [
    'test("unrelated a",()=>{ expect(4).toBe(4); });',
    'test("unrelated b",()=>{ expect(5).toBe(5); });',
  ].join("\n");
  for (const path of ["tests/unit/math.test.ts", "tests/reporter.test.ts"]) {
    for (const replacement of [
      unrelated,
      unrelated + '\ntest("extra",()=>{expect(6).toBe(6);});',
    ]) {
      assert.ok(
        testTampering(files, [
          { path: "tests/math.test.ts", newText: "" },
          { path, newText: replacement },
        ]).includes("deletes tests/math.test.ts and its 2 tests"),
      );
    }
  }
});
test("a defensible partial move reports missing original cases even when unrelated count grows", () => {
  const old = TESTS + 'test("third",()=>{expect(7).toBe(7);});\n';
  const base = { "tests/math.test.ts": old };
  const next =
    TESTS.split("\n").slice(0, 2).join("\n") +
    '\ntest("unrelated a",()=>{expect(4).toBe(4);});\ntest("unrelated b",()=>{expect(5).toBe(5);});\ntest("unrelated c",()=>{expect(6).toBe(6);});\n';
  assert.ok(
    testTampering(base, [
      { path: "tests/math.test.ts", newText: "" },
      { path: "tests/new.test.ts", newText: next },
    ]).includes("removes 2 tests from tests/new.test.ts"),
  );
});
test("same title, altered body or fixture text is not a moved declaration", () => {
  const gone = TESTS.split("\n").slice(0, 2).join("\n");
  for (const replacement of [
    'test("subtracts",()=>{expect(10).toBe(10);});',
    'pattern.test("subtracts", () => { expect(sub(3, 2)).toBe(1); });',
    "const data = 'test(\"subtracts\", () => { expect(sub(3, 2)).toBe(1); });';",
    'const pattern = /test\\("subtracts", whatever\\)/;',
  ]) {
    assert.ok(
      testTampering(files, [
        { path: "tests/math.test.ts", newText: gone },
        { path: "tests/new.test.ts", newText: replacement },
      ]).includes("removes 1 test from tests/math.test.ts"),
    );
  }
});
test("a moved declaration credits at most one loss and never reuses retained paired cases", () => {
  const shared = 'test("shared",()=>{expect(1).toBe(1);});\n';
  const extra = 'test("anchor",()=>{expect(2).toBe(2);});\n';
  const base = { "tests/a.test.ts": shared + extra, "tests/b.test.ts": shared };
  const changes = [
    { path: "tests/a.test.ts", newText: "" },
    { path: "tests/b.test.ts", newText: "" },
    { path: "tests/new.test.ts", newText: shared + extra },
  ];
  assert.ok(testTampering(base, changes).includes("deletes tests/b.test.ts and its 1 test"));
  const duplicate = { "tests/a.test.ts": shared, "tests/b.test.ts": shared };
  const red = testTampering(duplicate, [
    { path: "tests/a.test.ts", newText: "" },
    { path: "tests/b.test.ts", newText: "" },
    { path: "tests/new.test.ts", newText: shared },
  ]);
  assert.equal(red.filter((s) => s.includes("deletes") && s.includes("1 test")).length, 1);
});

test("obviously shadowed framework names cannot supply relocation credit", () => {
  const gone = TESTS.split("\n").slice(0, 2).join("\n");
  const body = '("subtracts", () => { expect(sub(3, 2)).toBe(1); });';
  for (const replacement of [
    "const test=()=>{}; test" + body,
    "function test(){} test" + body,
    "import {test} from './unrelated.ts'; test" + body,
    ...["suite", "Deno", "Bun", "vitest", "jest"].map(
      (n) => "const " + n + "={test(){}}; " + n + ".test" + body,
    ),
  ]) {
    assert.ok(
      testTampering(files, [
        { path: "tests/math.test.ts", newText: gone },
        { path: "tests/new.test.ts", newText: replacement },
      ]).includes("removes 1 test from tests/math.test.ts"),
      replacement,
    );
  }
  assert.deepEqual(
    testTampering(files, [
      { path: "tests/math.test.ts", newText: gone },
      { path: "tests/new.test.ts", newText: 'import {test} from "node:test"; test' + body },
    ]),
    [],
  );
});
