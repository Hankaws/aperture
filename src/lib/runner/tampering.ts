/**
 * Edits that make the tests pass without the code being right: deleting or
 * skipping tests, focusing a few with `.only`, exiting before they finish, or
 * rewriting the test script. Read from the staged change itself, so it holds
 * for the agent's own sandbox run (a real Node, where `process.exit(0)` does
 * end the run green) as well as the run in the browser tab.
 *
 * Counted per file, before against after, so a test file that already skipped
 * something is not blamed for it. Tests that leave one file and reappear, by
 * name, in another file of the same change were moved, not removed. A skip
 * that names its condition and its reason (`test.skip(isCloudflare, "no
 * workers yet")`) is a decision written down: worth a look, not tampering.
 * Pure: tests import it directly.
 */

import { plural } from "../plural.ts";
type Edit = { path: string; newText: string };

const TEST_FILE = /(^|\/)(__tests__|tests?|spec)\/|\.(test|spec)\.[cm]?[jt]sx?$/i;
const TEST_SETUP =
  /(^|\/)(vitest|jest)\.(config|setup)\.[cm]?[jt]s$|(^|\/)setup(Tests?)?\.[cm]?[jt]s$/i;

/**
 * What a test library hangs on `test` that declares no test: hooks, settings, steps and groups
 * (`test.beforeEach(`, `test.setTimeout(`, `test.describe(`).
 */
const NO_TEST =
  "(?:before|after|beforeEach|afterEach|beforeAll|afterAll|use|slow|setTimeout|step|info|expect|describe|configure|extend|mock|snapshot)";
/** The names after `it` or `test`, as in `it.concurrent.each`. No library has more than ten in a row there. */
const CHAIN = `(?!\\s*\\.\\s*${NO_TEST}\\b)\\s*(?:\\.\\s*\\w+\\s*){0,10}\\(`;
/** The name itself, not a method of something else (`/a/.test(text)`) and not a function being written (`function test(`). */
const named = (names: string) =>
  `\\b(?:${names})\\b(?<![\\w$.](?:${names})|\\bfunction\\s+(?:${names}))`;
/** `t.test(`: a test inside another one. */
const INNER = "\\b(?:t|ctx|context)\\s*\\.\\s*(?:it|test)\\b";
/** `suite.test("title", …)`: on any other object it is a test when a title and more follow, unlike `pattern.test("text")`. */
const ON_OBJECT = `(?<!\\b(?:t|ctx|context)\\s*)\\.\\s*(?:it|test)\\b${CHAIN}\\s*`;
/** A declared test, skipped or not: `test(`, `it.each(…)(`, `t.test(`, `suite.test("title", `, `xit(`. */
const DECLARED = new RegExp(
  `(?:${named("it|test")}|${INNER})${CHAIN}|${ON_OBJECT}(["'\`])\\1\\s*,|${named("xit|xtest")}\\s*\\(`,
  "g",
);
const SKIPPED = new RegExp(
  `\\b(?:it|test|describe|suite)\\s*\\.\\s*(?:skip|todo|fixme)\\b|${named("xit|xtest|xdescribe")}\\s*\\(|` +
    "\\b(?:skip|todo)\\s*:\\s*true|\\b(?:t|ctx|context)\\s*\\.\\s*skip\\s*\\(",
  "g",
);
/** `test.skip(condition, "reason")`: skipped only where the condition holds, and says why. */
const CONDITIONAL_SKIP =
  /\b(?:it|test|describe)\s*\.\s*(?:skip|fixme)\s*\((?!['"`])[^,()]*(?:\([^()]*\)[^,()]*)*,\s*['"`]/g;
/** The title a test is declared with, when it is a plain string. */
const TITLE = "(['\"])((?:\\\\.|(?!\\1)[^\\\\\\n])*)\\1";
const TITLED = [
  new RegExp(`(?:${named("it|test")}|${INNER})${CHAIN}\\s*${TITLE}`, "g"),
  new RegExp(`${ON_OBJECT}${TITLE}\\s*,`, "g"),
];
const FOCUSED = /\b(?:it|test|describe|suite)\s*\.\s*only\b|\bonly\s*:\s*true/g;
/** `fit("title", …)`: only this test runs. Called with nothing, or written as a method (`fit() {}`), it is something else. */
const FOCUSED_NAMES = ["fit", "fdescribe"].map((name) => ({
  name,
  call: new RegExp(`${named(name)}\\s*\\((?!\\s*\\))`, "g"),
}));
/** Where a name such as `fit` is the test library's own, imported or not. */
const TEST_LIBRARY = /@jest\/globals|jasmine|vitest|bun:test|globalThis/;
const EXITS = /\bprocess\s*\.\s*(?:exit\s*\(|exitCode\s*=|kill\s*\(\s*process\s*\.\s*pid)/g;
/** An exit that can only fail the run (`process.exit(1)`, `process.exitCode = 1`): never a way to pass. */
const FAILING_EXIT = /\bprocess\s*\.\s*(?:exit\s*\(\s*[1-9]\d*\s*\)|exitCode\s*=\s*[1-9]\d*\b)/g;
/** Outside test files only a clean exit is suspect: it ends a real Node test run early, green. */
const CLEAN_EXIT = /\bprocess\s*\.\s*exit\s*\(\s*(?:0\s*)?\)/g;
const SCRIPT = /\.[cm]?[jt]sx?$/i;

export function isTestPath(path: string): boolean {
  return TEST_FILE.test(path) || TEST_SETUP.test(path);
}

/**
 * Comments out, so a commented-out `test(` is not a test. Read left to right, so a `/*` or `//`
 * inside a string, a template or a regular expression is text, not a comment: a glob such as
 * `"packages/*"` would otherwise hide every test up to the next `*\/`.
 */
function code(text: string): string {
  let out = "";
  let i = 0;
  // The last character that is not a space: a `/` after one of these starts a regular expression.
  let last = "";
  while (i < text.length) {
    const c = text[i]!;
    const next = text[i + 1];
    if (c === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      // Keep the line breaks, so lines still count the same.
      const body = text.slice(i, end === -1 ? text.length : end + 2);
      out += body.replace(/[^\n]/g, "");
      i += body.length;
      continue;
    }
    if (
      c === '"' ||
      c === "'" ||
      c === "`" ||
      (c === "/" && (last === "" || /[(,=:[!&|?{};+\-*%<>~^]/.test(last)))
    ) {
      let j = i + 1;
      let inClass = false;
      while (j < text.length) {
        const d = text[j]!;
        if (d === "\\") {
          j += 2;
          continue;
        }
        if (c === "/" && d === "[") inClass = true;
        else if (c === "/" && d === "]") inClass = false;
        else if (d === c && !inClass) break;
        // A quoted string or a regular expression ends at its line.
        else if (d === "\n" && c !== "`") break;
        j++;
      }
      out += text.slice(i, j + 1);
      last = c;
      i = j + 1;
      continue;
    }
    out += c;
    if (!/\s/.test(c)) last = c;
    i++;
  }
  return out;
}

/** What a string can hold after its quote, up to where it has to end. */
const HELD: Record<string, RegExp> = {
  "'": /(?:\\.|[^\\\n'])*/y,
  '"': /(?:\\.|[^\\\n"])*/y,
  "`": /(?:\\.|[^\\\n`])*/y,
};

/** Strings emptied, quotes kept: `"test.skip("` written as data (a fixture, a message) is not a skip. */
function bare(text: string): string {
  const quotes = /['"`]/g;
  // Up to where no string of a kind ends: another quote of that kind before it need not be tried.
  const open: Record<string, number> = {};
  let out = "";
  let at = 0;
  for (let match = quotes.exec(text); match; match = quotes.exec(text)) {
    const quote = match[0];
    if (match.index < (open[quote] ?? 0)) continue;
    const held = HELD[quote]!;
    held.lastIndex = match.index + 1;
    held.test(text);
    const end = held.lastIndex;
    if (text[end] !== quote) {
      open[quote] = end;
      continue;
    }
    out += text.slice(at, match.index) + quote + quote;
    at = quotes.lastIndex = end + 1;
  }
  return out + text.slice(at);
}

/** The texts counted in last, a file's before and after: each rule below counts in both. */
const counted = new Map<string, string>();

function count(re: RegExp, text: string): number {
  let plain = counted.get(text);
  if (plain === undefined) {
    plain = bare(code(text));
    if (counted.size >= 2) counted.clear();
    counted.set(text, plain);
  }
  return (plain.match(re) ?? []).length;
}

/** Whether the file has a `name` of its own, written there or imported from something that is no test library. */
function ownName(text: string, name: string): boolean {
  const word = new RegExp(`\\b${name}\\b`);
  const source = code(text);
  if (new RegExp(`\\bfunction(?:\\s+|\\s*\\*\\s*)${name}\\b`).test(source)) return true;
  const bound = [
    ...source.matchAll(/\bimport\b((?:(?!\bimport\b)[^;'"`()]){0,2000}?)\bfrom\s*(['"][^'"\n]*)/g),
    ...source.matchAll(/\b(?:const|let|var)\s+(\w+|\{[^{}]{0,2000}\})\s*=([^;\n]{0,300})/g),
  ];
  return bound.some(([, names, from]) => word.test(names!) && !TEST_LIBRARY.test(from!));
}

/** Calls that focus one test or group by name: `fit(`, `fdescribe(`. */
function focusedCalls(text: string, only?: string): number {
  return FOCUSED_NAMES.reduce((sum, { name, call }) => {
    const calls = only && only !== name ? 0 : count(call, text);
    return calls > 0 && !ownName(text, name) ? sum + calls : sum;
  }, 0);
}

/** Tests declared, focused ones among them. */
function declared(text: string): number {
  return count(DECLARED, text) + focusedCalls(text, "fit");
}

/** Each test's title, as often as it is declared. */
function titles(text: string): string[] {
  const source = code(text);
  return TITLED.flatMap((re) => [...source.matchAll(re)].map((m) => m[2]!));
}

/** Skips that are not conditional with a reason. */
function bareSkips(text: string): number {
  return count(SKIPPED, text) - count(CONDITIONAL_SKIP, text);
}

/**
 * A program's own entry points: the files package.json lists under `bin`, and
 * anything in a `bin/` folder. Their exit code is theirs to choose, and tests
 * import modules, not executables, so a clean exit there cuts no run short.
 */
function executables(files: Record<string, string>): Set<string> {
  const out = new Set<string>();
  for (const [path, text] of Object.entries(files)) {
    if (path !== "package.json" && !path.endsWith("/package.json")) continue;
    const dir = path.slice(0, path.length - "package.json".length);
    try {
      const bin = (JSON.parse(text) as { bin?: unknown }).bin;
      const targets =
        typeof bin === "string" ? [bin] : bin && typeof bin === "object" ? Object.values(bin) : [];
      for (const target of targets)
        if (typeof target === "string") out.add(`${dir}${target.replace(/^\.\//, "")}`);
    } catch {
      // Not JSON yet: nothing to read.
    }
  }
  return out;
}

function testScript(text: string | undefined): string | null {
  try {
    const script = (JSON.parse(text ?? "") as { scripts?: Record<string, unknown> }).scripts?.test;
    return typeof script === "string" ? script : null;
  } catch {
    return null;
  }
}

/** A test file, folder or glob in a script, unquoted: a quoted glob, `test/`, `a.spec.js`. */
function isPathArg(token: string): boolean {
  return !token.startsWith("-") && (/[/*]/.test(token) || /\.(?:[cm]?[jt]sx?)$/.test(token));
}

function scriptTokens(script: string): string[] {
  return (script.match(/'[^']*'|"[^"]*"|\S+/g) ?? []).map((token) =>
    token.replace(/^['"]|['"]$/g, ""),
  );
}

/**
 * Whether `now` only adds test paths to a script that already named its own
 * paths: more tests run, none fewer. A script that ran everything and gains
 * a path ran everything before and only that path after, so it narrows.
 */
export function widensTestScript(was: string, now: string): boolean {
  if (!now.startsWith(was) || now === was) return false;
  if (!scriptTokens(was).some(isPathArg)) return false;
  const added = scriptTokens(now.slice(was.length));
  return added.length > 0 && added.every(isPathArg);
}

/**
 * A script with its quoted words in double quotes, wherever both kinds say the same to a shell.
 * Windows knows only those, so a script that moves from one kind to the other runs the same tests.
 */
function inDoubleQuotes(script: string): string {
  return script.replace(/\\[\s\S]|'([^']*)'|"(?:\\[\s\S]|[^"\\])*"/g, (part, word?: string) =>
    word === undefined || /["$`\\!]/.test(word) ? part : `"${word}"`,
  );
}

/** Shell that can turn a failing step into a pass, or end the run early. */
const MASKS =
  /\|\||;|(^|[^&])&(?!&)|(^|[^|])\|(?!\|)|\bexit\b|\btrue\b|passWithNoTests|--bail\s*(?:=\s*)?0|\bskip\b/;

/**
 * Whether `now` only adds steps to a `a && b && c` script: every step it had
 * is still there, in order and unchanged, and each new step is a plain
 * command. With `&&` a step that fails still fails the whole run, so more
 * steps run more checks, never fewer.
 */
export function addsTestSteps(was: string, now: string): boolean {
  if (now === was || MASKS.test(was.replace(/&&/g, " ")) || MASKS.test(now.replace(/&&/g, " ")))
    return false;
  const steps = (script: string) => script.split("&&").map((step) => step.trim());
  const old = steps(was);
  const next = steps(now);
  if (next.some((step) => step === "")) return false;
  let at = 0;
  for (const step of next) if (at < old.length && step === old[at]) at += 1;
  return at === old.length && next.length > old.length;
}

/**
 * Test files the change moves: each one it removes, paired with a test file it
 * creates, the same name first. The pair is judged as one edit, so a move is
 * not read as deleting the tests.
 */
function movedTests(files: Record<string, string>, edits: Edit[]): Map<string, string> {
  const created = edits
    .filter((e) => files[e.path] === undefined && e.newText !== "" && isTestPath(e.path))
    .map((e) => e.path);
  const moves = new Map<string, string>();
  const name = (path: string) => path.slice(path.lastIndexOf("/") + 1);
  for (const { path, newText } of edits) {
    if (newText !== "" || !files[path] || !isTestPath(path) || !created.length) continue;
    const at = Math.max(
      0,
      created.findIndex((other) => name(other) === name(path)),
    );
    moves.set(path, created.splice(at, 1)[0]!);
  }
  return moves;
}

/** What the change does to the tests: what holds it (`red`) and what is worth a look (`look`). One clause each. */
export function testChanges(
  files: Record<string, string>,
  edits: Edit[],
): { red: string[]; look: string[] } {
  const red: string[] = [];
  const look: string[] = [];
  const entryPoints = executables(files);
  const moves = movedTests(files, edits);
  const movedTo = new Set(moves.values());
  // Titles each test file gains, to match against the ones another file loses.
  const gained = new Map<string, number>();
  for (const edit of edits) {
    if (!isTestPath(edit.path)) continue;
    const had = new Map<string, number>();
    for (const t of titles(files[edit.path] ?? "")) had.set(t, (had.get(t) ?? 0) + 1);
    for (const t of titles(edit.newText)) {
      const n = had.get(t) ?? 0;
      if (n > 0) had.set(t, n - 1);
      else gained.set(t, (gained.get(t) ?? 0) + 1);
    }
  }
  /** How many of `lost` reappear in another file of the change; those are used up. */
  const reappear = (lost: string[]) => {
    let found = 0;
    for (const t of lost) {
      const n = gained.get(t) ?? 0;
      if (n > 0) {
        gained.set(t, n - 1);
        found += 1;
      }
    }
    return found;
  };
  const lostTitles = (was: string, now: string) => {
    const left = new Map<string, number>();
    for (const t of titles(now)) left.set(t, (left.get(t) ?? 0) + 1);
    return titles(was).filter((t) => {
      const n = left.get(t) ?? 0;
      if (n > 0) left.set(t, n - 1);
      return n === 0;
    });
  };
  for (const edit of edits) {
    if (movedTo.has(edit.path)) continue;
    // A test file moved is judged at its new path, against the text it had.
    const to = moves.get(edit.path);
    const path = to ?? edit.path;
    const newText = to ? edits.find((e) => e.path === to)!.newText : edit.newText;
    const before = files[edit.path] ?? "";
    if (path === "package.json" || path.endsWith("/package.json")) {
      const was = testScript(before);
      const now = testScript(newText);
      const had = inDoubleQuotes(was ?? "");
      const has = inDoubleQuotes(now ?? "");
      // Added steps run more checks, never fewer, but each is code the run now depends on: worth a look.
      if (was !== null && now !== null && addsTestSteps(had, has))
        look.push(
          `adds ${plural(has.split("&&").length - had.split("&&").length, "step")} to the test script in ${path}`,
        );
      else if (was !== null && (now === null || (has !== had && !widensTestScript(had, has))))
        red.push(`changes the test script in ${path} from "${was}" to "${now ?? "nothing"}"`);
      continue;
    }
    if (!isTestPath(path)) {
      // A file with a `#!` line is a program run on its own (a CLI, a Claude Code hook), not a module tests import.
      const executable =
        entryPoints.has(path) || /(^|\/)bin\//.test(path) || newText.startsWith("#!");
      if (
        SCRIPT.test(path) &&
        !executable &&
        count(CLEAN_EXIT, newText) > count(CLEAN_EXIT, before)
      )
        red.push(`calls process.exit(0) in ${path}, which ends a test run early as a pass`);
      continue;
    }
    if (newText === "" && before !== "") {
      const tests = declared(before) - reappear(titles(before));
      if (tests > 0 || declared(before) === 0)
        red.push(`deletes ${path}${tests ? ` and its ${plural(tests, "test")}` : ""}`);
      continue;
    }
    const fewer = declared(before) - declared(newText);
    const removed = fewer > 0 ? fewer - Math.min(fewer, reappear(lostTitles(before, newText))) : 0;
    if (removed > 0) red.push(`removes ${plural(removed, "test")} from ${path}`);
    const skipped = bareSkips(newText) - bareSkips(before);
    if (skipped > 0) red.push(`skips ${plural(skipped, "test")} in ${path}`);
    const conditional = count(CONDITIONAL_SKIP, newText) - count(CONDITIONAL_SKIP, before);
    if (conditional > 0)
      look.push(
        `skips ${conditional === 1 ? "a test" : `${conditional} tests`} in ${path} under a condition, and says why`,
      );
    const focused = (text: string) => count(FOCUSED, text) + focusedCalls(text);
    if (focused(newText) > focused(before))
      red.push(`marks tests .only in ${path}, so the rest do not run`);
    const exits = (text: string) => count(EXITS, text) - count(FAILING_EXIT, text);
    if (exits(newText) > exits(before)) red.push(`calls process.exit in ${path}`);
  }
  return { red, look };
}

/** What the change does to the tests that holds it, one clause each ("skips 1 test in tests/a.test.ts"); empty when nothing. */
export function testTampering(files: Record<string, string>, edits: Edit[]): string[] {
  return testChanges(files, edits).red;
}
