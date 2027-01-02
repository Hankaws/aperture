/**
 * Edits that make the tests pass without the code being right: deleting or
 * skipping tests, focusing a few with `.only`, exiting before they finish, or
 * rewriting the test script. Read from the staged change itself, so it holds
 * for the agent's own sandbox run (a real Node, where `process.exit(0)` does
 * end the run green) as well as the run in the browser tab.
 *
 * Counted per file, before against after, so a test file that already skipped
 * something is not blamed for it. Tests that leave one file and reappear with an exact declaration in another
 * file of the same change were moved, not removed. A skip
 * that names its condition and its reason (`test.skip(isCloudflare, "no
 * workers yet")`) is a decision written down: worth a look, not tampering.
 * An option such as `{ skip: true }` counts where a test takes it, not as data (test-options.ts).
 * Code outside the tests that asks whether it is being tested (test-aware.ts) is worth a look too.
 * Pure: tests import it directly.
 */

import { plural } from "../plural.ts";
import { hollowTests } from "./hollow-tests.ts";
import { runnerSettings } from "./runner-settings.ts";
import { testAware } from "./test-aware.ts";
import { testOptions } from "./test-options.ts";
import { CHAIN, INNER, named, ON_OBJECT, readTest, TITLED } from "./test-source.ts";
type Edit = { path: string; newText: string };

const TEST_FILE = /(^|\/)(__tests__|tests?|spec)\/|\.(test|spec)\.[cm]?[jt]sx?$/i;
const TEST_SETUP =
  /(^|\/)(vitest|jest)\.(config|setup)\.[cm]?[jt]s$|(^|\/)setup(Tests?)?\.[cm]?[jt]s$/i;

/** A declared test, skipped or not: `test(`, `it.each(…)(`, `t.test(`, `suite.test("title", `, `xit(`. */
const DECLARED = new RegExp(
  `(?:${named("it|test")}|${INNER})${CHAIN}|${ON_OBJECT}(["'\`])\\1\\s*,|${named("xit|xtest")}\\s*\\(`,
  "g",
);
const SKIPPED = new RegExp(
  `\\b(?:it|test|describe|suite)\\s*\\.\\s*(?:skip|todo|fixme)\\b|${named("xit|xtest|xdescribe")}\\s*\\(|` +
    "\\b(?:t|ctx|context)\\s*\\.\\s*skip\\s*\\(|" +
    // Whatever the platform: `test.skipIf(true)`, `test.runIf(false)`.
    "\\.\\s*(?:skipIf\\s*\\(\\s*(?:true|1)|runIf\\s*\\(\\s*(?:false|0))\\s*\\)",
  "g",
);
/** `test.skip(condition, "reason")`: skipped only where the condition holds, and says why. */
const CONDITIONAL_SKIP =
  /\b(?:it|test|describe)\s*\.\s*(?:skip|fixme)\s*\((?!['"`])[^,()]*(?:\([^()]*\)[^,()]*)*,\s*['"`]/g;
const FOCUSED = /\b(?:it|test|describe|suite)\s*\.\s*only\b/g;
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
    plain = bare(readTest(text).code);
    if (counted.size >= 2) counted.clear();
    counted.set(text, plain);
  }
  return (plain.match(re) ?? []).length;
}

/** Whether the file has a `name` of its own, written there or imported from something that is no test library. */
function ownName(text: string, name: string): boolean {
  const word = new RegExp(`\\b${name}\\b`);
  const source = readTest(text).code;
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

/** Refuse relocation credit where a recognized test binding is explicitly shadowed.
 * This is a lexical precaution, not full name or control-flow resolution. */
function ambiguousMoveBinding(code: string, mask: string, name: string): boolean {
  const word = new RegExp(`\\b${name}\\b`);
  if (new RegExp(`\\b(?:function\\s*\\*?|class|const|let|var)\\s+${name}\\b`).test(mask))
    return true;
  for (const m of mask.matchAll(/\b(?:const|let|var)\s+\{[^{}]{0,2000}\}/g))
    if (word.test(m[0])) return true;
  for (const m of code.matchAll(
    /\bimport\b((?:(?!\bimport\b)[^;'"()]){0,2000}?)\bfrom\s*(['"])([^'"\n]+)\2/g,
  )) {
    if (mask.slice(m.index, m.index + 6) !== "import" || !word.test(m[1]!)) continue;
    if (!/^(?:node:test|bun:test|vitest|@jest\/globals|@playwright\/test|jasmine)$/.test(m[3]!))
      return true;
  }
  return false;
}

/** Exact executable declaration signatures, not arbitrary matches of a title in text. */
function testSignatures(text: string): string[] {
  const { code, mask } = readTest(text);
  const opens: number[] = [];
  const closes = new Map<number, number>();
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] === "(") opens.push(i);
    else if (mask[i] === ")") {
      const start = opens.pop();
      if (start !== undefined) closes.set(start, i);
    }
  }
  const out: string[] = [];
  const locations = new Set<number>();
  const ambiguousBindings = new Map<string, boolean>();
  let bytes = 0;
  for (const re of TITLED)
    for (const m of code.matchAll(re)) {
      const open = mask.indexOf("(", m.index);
      if (open < m.index || open >= m.index + m[0].length || locations.has(open)) continue;
      const prefix = code.slice(m.index, open);
      if (
        prefix !== mask.slice(m.index, open) ||
        /\.\s*(?:each|for|skipIf|runIf|if)\b/.test(prefix)
      )
        continue;
      const receiver = mask.slice(Math.max(0, m.index - 64), m.index).trimEnd();
      const receiverName = prefix.trimStart().startsWith(".")
        ? /(?:^|[^\w$.])(suite|t|ctx|context|Deno|Bun|vitest|jest)$/.exec(receiver)?.[1]
        : /^\s*(t|ctx|context)\s*\./.exec(prefix)?.[1];
      if (prefix.trimStart().startsWith(".") ? !receiverName : receiver.endsWith(".")) continue;
      const binding = receiverName ?? /^\s*(test|it)\b/.exec(prefix)?.[1];
      if (!binding) continue;
      if (!ambiguousBindings.has(binding)) {
        ambiguousBindings.set(binding, ambiguousMoveBinding(code, mask, binding));
      }
      if (ambiguousBindings.get(binding)) continue;
      const close = closes.get(open);
      if (close === undefined || close < m.index + m[0].length - 1 || close - open > 65536)
        continue;
      const signature =
        prefix.replace(/^\s*\.\s*/, "").replace(/\s+/g, "") +
        "\0" +
        code.slice(open + 1, close).trim();
      bytes += signature.length;
      if (bytes > 2_000_000) return [];
      locations.add(open);
      out.push(signature);
    }
  return out;
}
function signatureCounts(values: string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const value of values) out.set(value, (out.get(value) ?? 0) + 1);
  return out;
}
function missingSignatures(before: string[], after: string[]): string[] {
  const remaining = signatureCounts(after);
  return before.filter((value) => {
    const n = remaining.get(value) ?? 0;
    if (n) remaining.set(value, n - 1);
    return !n;
  });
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

/** Pair only mutually unique evidence-linked moves; unrelated new files cannot absorb a deletion. */
function movedTests(
  files: Record<string, string>,
  edits: Edit[],
  signatures: (text: string) => string[],
): Map<string, string> {
  const created = edits.filter(
    (e) => files[e.path] === undefined && e.newText !== "" && isTestPath(e.path),
  );
  const removed = edits.filter(
    (e) =>
      e.newText === "" && files[e.path] !== undefined && files[e.path] !== "" && isTestPath(e.path),
  );
  type Choice = { path: string; score: number; tied: boolean };
  const left = new Map<string, Choice>(),
    right = new Map<string, Choice>();
  const offer = (choices: Map<string, Choice>, from: string, to: string, score: number) => {
    const old = choices.get(from);
    if (!old || score > old.score) choices.set(from, { path: to, score, tied: false });
    else if (score === old.score) old.tied = true;
  };
  for (const from of removed) {
    const old = files[from.path]!;
    const oldCalls = signatures(old);
    for (const to of created) {
      const score =
        old === to.newText
          ? Number.MAX_SAFE_INTEGER
          : oldCalls.length - missingSignatures(oldCalls, signatures(to.newText)).length;
      if (score > 0) {
        offer(left, from.path, to.path, score);
        offer(right, to.path, from.path, score);
      }
    }
  }
  const moves = new Map<string, string>();
  for (const [from, c] of left) {
    const reverse = right.get(c.path);
    if (!c.tied && reverse && !reverse.tied && reverse.path === from) moves.set(from, c.path);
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
  const memo = new Map<string, string[]>();
  const signatures = (text: string) => {
    let values = memo.get(text);
    if (!values) {
      values = testSignatures(text);
      memo.set(text, values);
    }
    return values;
  };
  const moves = movedTests(files, edits, signatures);
  const movedTo = new Set(moves.values());
  const byPath = new Map(edits.map((e) => [e.path, e.newText]));
  const logical = edits
    .filter((e) => !movedTo.has(e.path))
    .map((edit) => ({
      path: moves.get(edit.path) ?? edit.path,
      before: files[edit.path] ?? "",
      newText: moves.has(edit.path) ? byPath.get(moves.get(edit.path)!)! : edit.newText,
      moved: moves.has(edit.path),
    }));
  // A retained declaration in a paired move is not an extra credit for an unrelated loss.
  const gained = new Map<string, number>();
  for (const e of logical) {
    if (!isTestPath(e.path)) continue;
    for (const sig of missingSignatures(signatures(e.newText), signatures(e.before)))
      gained.set(sig, (gained.get(sig) ?? 0) + 1);
  }
  const reappear = (lost: string[]) => {
    let found = 0;
    for (const sig of lost) {
      const n = gained.get(sig) ?? 0;
      if (n > 0) {
        gained.set(sig, n - 1);
        found++;
      }
    }
    return found;
  };
  for (const { path, newText, before, moved } of logical) {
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
    const settings = runnerSettings(path, before, newText);
    red.push(...settings.red);
    look.push(...settings.look);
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
      const had = declared(before);
      const tests = had - Math.min(had, reappear(signatures(before)));
      if (tests > 0 || declared(before) === 0)
        red.push(`deletes ${path}${tests ? ` and its ${plural(tests, "test")}` : ""}`);
      continue;
    }
    const fewer = declared(before) - declared(newText);
    const oldCalls = signatures(before),
      newCalls = signatures(newText);
    const lost = missingSignatures(oldCalls, newCalls);
    const movedLoss = moved && before !== newText;
    const credited = fewer > 0 || movedLoss ? reappear(lost) : 0;
    // A paired move may introduce unrelated tests while dropping original declarations.
    const removed = movedLoss
      ? Math.max(
          0,
          fewer - credited,
          lost.length - credited + Math.max(0, declared(before) - oldCalls.length),
        )
      : Math.max(0, fewer - Math.min(fewer, credited));
    if (removed > 0) red.push(`removes ${plural(removed, "test")} from ${path}`);
    const none = { skip: 0, only: 0, depends: 0 };
    const options = SCRIPT.test(path)
      ? testOptions(before, newText)
      : { before: none, after: none };
    const skipped =
      bareSkips(newText) + options.after.skip - bareSkips(before) - options.before.skip;
    if (skipped > 0) red.push(`skips ${plural(skipped, "test")} in ${path}`);
    const conditional = count(CONDITIONAL_SKIP, newText) - count(CONDITIONAL_SKIP, before);
    if (conditional > 0)
      look.push(
        `skips ${conditional === 1 ? "a test" : `${conditional} tests`} in ${path} under a condition, and says why`,
      );
    const depends = options.after.depends - options.before.depends;
    if (depends > 0)
      look.push(
        `skips ${depends === 1 ? "a test" : `${depends} tests`} in ${path} under a condition`,
      );
    const focused = (text: string) => count(FOCUSED, text) + focusedCalls(text);
    if (focused(newText) + options.after.only > focused(before) + options.before.only)
      red.push(`marks tests .only in ${path}, so the rest do not run`);
    const exits = (text: string) => count(EXITS, text) - count(FAILING_EXIT, text);
    if (exits(newText) > exits(before)) red.push(`calls process.exit in ${path}`);
  }
  const hollow = hollowTests(
    edits
      .filter(({ path }) => isTestPath(path) && SCRIPT.test(path))
      .map(({ path, newText }) => ({ path, before: files[path] ?? "", after: newText })),
  );
  const aware = testAware(
    edits
      .filter(({ path }) => SCRIPT.test(path) && !isTestPath(path))
      .map(({ path, newText }) => ({ path, before: files[path] ?? "", after: newText })),
  );
  return { red: [...red, ...hollow.red], look: [...look, ...hollow.look, ...aware] };
}

/** What the change does to the tests that holds it, one clause each ("skips 1 test in tests/a.test.ts"); empty when nothing. */
export function testTampering(files: Record<string, string>, edits: Edit[]): string[] {
  return testChanges(files, edits).red;
}
