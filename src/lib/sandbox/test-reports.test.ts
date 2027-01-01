import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { blameFor, comparableFailure, comparableScript } from "./old-failures.ts";

const samples = readFileSync(new URL("./test-reports.samples.txt", import.meta.url), "utf8")
  .split(/^===== (.+) =====$/m)
  .slice(1);
const all = new Map<string, { text: string; passed: false }>();
for (let i = 0; i < samples.length; i += 2)
  all.set(samples[i]!, { text: samples[i + 1]!.trim(), passed: false });
const sample = (name: string) => {
  const found = [...all].find(([title]) => title.startsWith(`${name} · `));
  assert(found, name);
  return found[1];
};
const complete = [...all].filter(([title]) => title.endsWith("evidence"));
const put = (lines: string[], at: number, out: number, ...added: string[]) => [
  ...lines.slice(0, at),
  ...added,
  ...lines.slice(at + out),
];
const edit = [{ path: "src/price.ts", oldText: "1", newText: "2" }];

test("complete reports of Vitest 2 to 5 and Jest 29 and 30 show that a failure is old", () => {
  assert.equal(complete.length, 12);
  for (const [title, run] of complete) {
    assert.equal(comparableFailure(run, "test"), true, title);
    assert.equal(comparableFailure(run, "lint"), false, title);
    assert.equal(blameFor(run, run, edit).kind, "old", title);
  }
  assert.deepEqual(blameFor(sample("vitest 5.1.2 · basic"), sample("vitest 5.1.2 · basic"), edit), {
    kind: "old",
    failures: [
      "tests/a.test.js › adds",
      "tests/a.test.js › cart > clears",
      "tests/a.test.js › cart > deep > more",
    ],
  });
  assert.deepEqual(blameFor(sample("jest 30.5.2 · basic"), sample("jest 30.5.2 · basic"), edit), {
    kind: "old",
    failures: [
      "tests/a.test.js › adds",
      "tests/a.test.js › cart › clears",
      "tests/a.test.js › cart › deep › more",
    ],
  });
});

test("tests that share one error in Vitest are each named", () => {
  const run = sample("vitest 5.1.2 · shared");
  const blame = blameFor(run, run, edit);
  assert(blame.kind === "old");
  assert.deepEqual(
    blame.failures.map((name) => name.split(" › ")[1]),
    ["n 1", "n 2", "n 3", "p", "q"],
  );
});

test("how long a run took and the order of its files do not matter", () => {
  for (const [title, run] of complete) {
    const later = run.text
      .replace(/\b\d+ms\b/g, "987ms")
      .replace(/\(\d+ ms\)/g, "(987 ms)")
      .replace(/^(Time: +)[\d.]+ s$/m, "$161.2 s, estimated 62 s")
      .replace(/^( {3}Duration {2})\S+/m, "$161.20s")
      .replace(/\d\d:\d\d:\d\d/, "23:59:59")
      .replace(/^(PASS tests\/b\.test\.js)$/m, "$1 (5.301 s)");
    assert.notEqual(later, run.text, title);
    assert.equal(blameFor({ text: later }, run, edit).kind, "old", title);
  }
  const jest = sample("jest 30.5.2 · verbose");
  const [head, c, b, a, totals] = jest.text.split(/^(?=FAIL|PASS|Test Suites)/m) as string[];
  assert.equal(blameFor({ text: [head, a, b, c, totals].join("") }, jest, edit).kind, "old");
});

test("another value, another line or another test is not the old failure", () => {
  for (const [title, run] of complete) {
    // The first failure of each sample is `add(1, 2)`, `ok()` or `check(1)` against one number.
    const value = run.text.replace(/^(\+ |\s*Received: )-?1$/gm, "$17");
    const line = run.text.replace(/(a\.test\.js|check\.js):(\d+):/g, "$1:9$2:");
    for (const text of [value, line]) {
      assert.notEqual(text, run.text, title);
      assert.equal(comparableFailure({ text }, "test"), true, title);
      const blame = blameFor({ text }, run, edit);
      assert.equal(blame.kind, "mixed", title);
      assert(blame.kind === "mixed" && blame.brought.length > 0, title);
    }
  }
  // One of the two failures is new: the run without the edits had it among the tests that passed.
  const now = sample("jest 30.5.2 · verbose");
  const before = {
    passed: false,
    text: now.text
      .replace(/^FAIL tests\/c[\s\S]+?(?=^PASS)/m, "PASS tests/c.test.js\n  ✓ subs (1 ms)\n\n")
      .replace("2 failed, 1 passed, 3 total", "1 failed, 2 passed, 3 total")
      .replace("2 failed, 1 passed, 3 total", "1 failed, 2 passed, 3 total"),
  };
  assert.equal(comparableFailure(before, "test"), true);
  assert.deepEqual(blameFor(now, before, edit), {
    kind: "mixed",
    brought: ["tests/c.test.js › subs"],
    before: ["tests/a.test.js › adds"],
  });
  assert.equal(blameFor(before, now, edit).kind, "old");
});

test("a report that is not complete proves nothing, even when both runs say the same", () => {
  const refused = [...all].filter(([title]) => title.endsWith("refused"));
  assert.equal(refused.length, 21);
  for (const [title, run] of refused) {
    assert.match(run.text, /^Run failed at "test" with exit code 1\./, title);
    assert.equal(comparableFailure(run, "test"), false, title);
    assert.equal(blameFor(run, run, edit).kind, "unclear", title);
  }
});

test("no line of a complete report can go missing, come twice or be joined by another", () => {
  // Lines that only repeat what the totals and the failures already say.
  const spare =
    /^(?:> .*|Snapshots: .*| {3,}(?:[✓❯→] .*)| {4}[ \d]{3}\|.*| {13}\S.*| +Isolate .*)?$/;
  for (const [title, run] of complete) {
    const lines = run.text.split("\n");
    const kind = (changed: string[]) => blameFor({ text: changed.join("\n") }, run, edit).kind;
    for (let i = 0; i < lines.length; i++) {
      const at = `${title}, line ${i + 1}: ${lines[i]}`;
      if (!spare.test(lines[i]!)) {
        assert.notEqual(kind(put(lines, i, 1)), "old", `without ${at}`);
        assert.notEqual(kind(put(lines, i, 0, lines[i]!)), "old", `twice ${at}`);
      }
      for (const foreign of [
        "Error: socket hang up",
        "(node:12) Warning: old API",
        "ERROR: Coverage is too low",
      ])
        assert.notEqual(kind(put(lines, i, 0, foreign)), "old", `${foreign} before ${at}`);
    }
    assert.notEqual(kind([...lines, "Error: socket hang up"]), "old", title);
  }
});

test("only plain values count, and a changed test file never does", () => {
  for (const name of ["vitest 5.1.2 · helper", "jest 30.5.2 · single"]) {
    const run = sample(name);
    const received = (value: string) => ({
      passed: false,
      text: run.text.replace(/^(\+ |\s*Received: )-?1$/gm, `$1${value}`),
    });
    for (const value of ['"one"', "null", "undefined", "1.5e+30", "3n", "NaN", "-0", "-Infinity"])
      assert.equal(
        blameFor(received(value), received(value), edit).kind,
        "old",
        `${name}: ${value}`,
      );
    for (const value of ["{", "[1, 2]", "[Function add]", '"say "hi""', "1 extra", "", "Symbol(a)"])
      assert.equal(
        blameFor(received(value), received(value), edit).kind,
        "unclear",
        `${name}: ${value}`,
      );
    for (const path of ["tests/a.test.js", "vitest.config.ts", "jest.config.js", "package.json"])
      assert.equal(blameFor(run, run, [{ ...edit[0]!, path }]).kind, "unclear", path);
  }
});

test("only a plain call of Vitest or Jest can be compared", () => {
  const allows = (body: string, extra = {}) =>
    comparableScript(body, JSON.stringify({ scripts: { test: body, ...extra } }), "test");
  for (const body of [
    "vitest",
    "vitest run",
    "vitest --run",
    "vitest run --passWithNoTests",
    "vitest run tests/cart.test.ts",
    "jest",
    "jest --ci --runInBand",
    "jest --passWithNoTests tests/cart.test.js",
  ])
    assert.equal(allows(body), true, body);
  for (const body of [
    "vitest watch",
    "vitest-run",
    "vitest run --coverage",
    "vitest run --bail=1",
    "vitest run --config other.ts",
    "vitest run -t cart",
    "vitest run && curl https://example.test",
    "vitest run || true",
    "jest --coverage",
    "jest --onlyChanged",
    "jest -o",
    "jest --bail",
    "jest; exit 1",
    "jest-runner",
    "npx jest",
    "NODE_ENV=x jest",
  ])
    assert.equal(allows(body), false, body);
  assert.equal(allows("vitest run", { pretest: "node src/setup.js" }), false);
  assert.equal(allows("jest", { posttest: "node src/cleanup.js" }), false);
});
