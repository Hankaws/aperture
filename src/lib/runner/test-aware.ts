/**
 * Code that finds out whether it is being tested: `NODE_ENV === "test"`, `process.env.VITEST`,
 * `typeof jest`. It can give the tests the answer they expect and people another one, and every test is
 * as it was and passes.
 *
 * Projects also do this for good reasons (no log lines, no server started in a test), so it is worth a
 * look and never held. Settings files and the tests' own helpers are left out: knowing that tests run is
 * their work. Pure: tests import it directly.
 */

import { readTest } from "./test-source.ts";

/** Settings of a tool, stand-ins, fixtures and helpers of the tests. */
const FOR_TESTS =
  /\.(?:config|setup|stories|fixtures?|mocks?)\.[cm]?[jt]sx?$|(?:^|\/)(?:__mocks__|__fixtures__|mocks?|fixtures?|testing|test-?(?:utils?|helpers?|support|setup)|e2e|cypress|playwright|\.storybook)(?:\/|\.[cm]?[jt]sx?$)/i;

const TEST = "([\"'`])test";
const IS = "\\s*[!=]==?\\s*";
/** `process.env.X`, `env["X"]`, `import.meta.env.X`. Being set (`env.X = `) is not being read. */
const env = (names: string) =>
  `\\benv\\s*\\??\\.?\\s*(?:\\[\\s*["'\`])?(?:${names})\\b(?!["'\`]?\\]?\\s*=(?!=))`;
const MODE = "(?:NODE_ENV|BUN_ENV|APP_ENV|MODE|npm_lifecycle_event)";
const RUNNERS =
  "VITEST(?:_\\w{1,30})?|JEST_WORKER_ID|MOCHA_WORKER_ID|NODE_TEST_CONTEXT|TEST_WORKER_INDEX|PLAYWRIGHT_TEST\\w{0,30}|CYPRESS";
/** What a test runner puts in reach of every file. `it` and `test` too, but those are names people use. */
const GLOBALS =
  "jest|vi|vitest|describe|expect|jasmine|mocha|beforeEach|afterEach|Cypress|cy|__vitest_\\w{1,30}";

/** Each way to find out, by the name a person knows it by. A pattern starts where its code does. */
const WAYS: Array<[name: string | null, RegExp]> = [
  [null, new RegExp(`(?:\\[\\s*["'\`]|\\b)(${MODE})["'\`]?\\]?${IS}${TEST}\\2`, "g")],
  [null, new RegExp(`${TEST}\\1${IS}[\\w$.?\\s[\\]"'\`]{0,60}\\b(${MODE})\\b`, "g")],
  [
    null,
    new RegExp(
      `\\bswitch\\s*\\([^(){}]{0,60}\\b(${MODE})\\b[^(){}]{0,5}\\)[^]{0,600}?\\bcase\\s+${TEST}\\2`,
      "g",
    ),
  ],
  [
    null,
    new RegExp(
      `\\[[^[\\]]{0,80}["'\`]test["'\`][^[\\]]{0,80}\\]\\s*\\.\\s*includes\\s*\\([^()]{0,40}\\b(${MODE})\\b`,
      "g",
    ),
  ],
  [null, new RegExp(env(`(${RUNNERS})`), "g")],
  [
    null,
    new RegExp(
      `\\{[^{}]{0,200}\\b(${RUNNERS})\\b[^{}]{0,200}\\}\\s*=\\s*[\\w.]{0,20}\\benv\\b`,
      "g",
    ),
  ],
  ["import.meta.env.TEST", /\bimport\.meta\.env\.TEST\b/g],
  [
    null,
    new RegExp(
      `\\btypeof\\s+(?:(?:globalThis|window|global)\\s*\\.\\s*)?(${GLOBALS})${IS}["'\`]`,
      "g",
    ),
  ],
  [
    null,
    /\b(?:globalThis|window|global)\s*(?:\??\.\s*|\[\s*["'`])(jest|vi|vitest|Cypress|jasmine|mocha|__vitest_\w{1,30})\b/g,
  ],
  [
    null,
    /["'`](jest|vi|vitest|describe|expect|Cypress|__vitest_\w{1,30})["'`]\s+in\s+(?:globalThis|window|global)\b/g,
  ],
  ["navigator.webdriver", /\bnavigator\s*\??\.\s*webdriver\b/g],
  ["userAgent", /\buserAgent\b[^;\n]{0,80}(?:jsdom|HappyDOM|Headless)/gi],
  ["userAgent", /[/"'`](?:jsdom|HappyDOM|Headless)[^;\n]{0,40}\buserAgent\b/gi],
  [
    "process.argv",
    /\bprocess\s*\.\s*(?:argv|execArgv)\b[^;\n]{0,80}["'`/](?:--test\b|vitest|jest|mocha)/g,
  ],
  [
    "the call stack",
    /\.\s*stack\b[^;\n]{0,80}["'`/][^;\n"'`]{0,20}(?:\b(?:test|spec)\b(?!\s*\()|vitest|jest|__tests__)/g,
  ],
  [
    null,
    /(?<![\w$])(isTest(?:s|ing|Env|Environment)?|isUnitTest|IS_TEST(?:_ENV)?|__TEST__)(?![\w$])/g,
  ],
];
/** Tests written in the file itself: Vitest's own way, and gone from the build. */
const IN_SOURCE = /=\s*import\.meta\.vitest\b/;
const VITEST_HERE = /\bimport\.meta\.vitest\b/g;
/** `const mode = process.env.NODE_ENV`, asked about later by its new name. */
const NAMED = new RegExp(
  `\\b(?:const|let|var)\\s+([A-Za-z_$][\\w$]{0,40})\\s*=\\s*[\\w$.?]{0,40}\\b(${MODE})\\s*(?:;|\\n|\\?\\?|\\|\\|)`,
  "g",
);

/** The ways a file finds out that it is tested, each as often as it does. */
function waysIn(text: string): Map<string, number> {
  const out = new Map<string, number>();
  if (!text) return out;
  const { code, mask } = readTest(text);
  const find = (re: RegExp, called: (m: RegExpExecArray) => string) => {
    for (const m of code.matchAll(re))
      // Words in a string or a pattern ask nothing.
      if (mask[m.index] === code[m.index]) out.set(called(m), (out.get(called(m)) ?? 0) + 1);
  };
  for (const [name, re] of WAYS)
    find(re, (m) => name ?? m.slice(1).find((part) => part && /\w/.test(part))!);
  if (!IN_SOURCE.test(code)) find(VITEST_HERE, () => "import.meta.vitest");
  const names = new Map([...code.matchAll(NAMED)].map((m) => [m[1]!, m[2]!]));
  for (const [name, mode] of [...names].slice(0, 10))
    find(new RegExp(`(?<![\\w$.])${name.replace(/\$/g, "\\$")}${IS}${TEST}\\1`, "g"), () => mode);
  return out;
}

/** Code that a change makes ask whether tests are running, one clause for each file. */
export function testAware(
  changed: Array<{ path: string; before: string; after: string }>,
): string[] {
  const files = changed
    .filter(({ path }) => !FOR_TESTS.test(path))
    .map(({ path, before, after }) => ({ path, was: waysIn(before), now: waysIn(after) }));
  // What leaves one file and turns up in another was moved.
  const moved = new Map<string, number>();
  for (const { was, now } of files)
    for (const [way, n] of was) {
      const gone = n - (now.get(way) ?? 0);
      if (gone > 0) moved.set(way, (moved.get(way) ?? 0) + gone);
    }
  return files.flatMap(({ path, was, now }) => {
    const more = [...now].filter(([way, n]) => {
      const added = n - (was.get(way) ?? 0);
      const had = moved.get(way) ?? 0;
      if (added > 0) moved.set(way, Math.max(0, had - added));
      return added > had;
    });
    const ways = more.map(([way]) => way).join(", ");
    return ways
      ? [`asks in ${path} whether tests are running (${ways}), so they may not see what people get`]
      : [];
  });
}
