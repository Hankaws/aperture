/**
 * Tests left out by the settings of the test runner instead of in the tests: a new `exclude`, a shorter
 * `include`, `passWithNoTests`. Every test file is as it was, and fewer of them run.
 *
 * Which tests run is often a fair thing to change, so that is worth a look. A run that passes with no
 * tests at all is not a run. Pure: tests import it directly.
 */

import { readTest } from "./test-source.ts";

const CONFIG =
  /(?:^|\/)(?:(?:vitest|jest|playwright|vite)\.(?:[\w-]+\.)?config|vitest\.workspace)\.[cm]?[jt]s$/;
const VITE = /(?:^|\/)vite[\w.-]*\.[cm]?[jt]s$/;
const NO_TESTS = /\bpassWithNoTests\s*:\s*true\b/;
/** Settings that leave out what they name, and those that run only what they name. */
const LEAVES_OUT = ["exclude", "testPathIgnorePatterns", "testIgnore", "grepInvert"];
const RUNS_ONLY = ["include", "testMatch", "testRegex", "testNamePattern", "grep"];

/** Vitest's settings are the ones right under `test: {`: `coverage.exclude` and `optimizeDeps.include` are not about tests. */
function own(path: string, text: string): { code: string; mask: string } {
  const read = readTest(text);
  if (!VITE.test(path)) return read;
  const open = /\btest\s*:\s*\{/.exec(read.mask);
  if (!open) return { code: "", mask: "" };
  let code = "";
  let mask = "";
  let depth = 1;
  for (let i = open.index + open[0].length; i < read.mask.length && depth > 0; i++) {
    const c = read.mask[i]!;
    if (c === "}") depth--;
    if (depth === 1) {
      code += read.code[i];
      mask += c;
    }
    if (c === "{") depth++;
  }
  return { code, mask };
}

/** What a setting names: the strings and patterns in its value, or the value itself when it holds neither. Null when it is not set. */
function named(read: { code: string; mask: string }, key: string): string[] | null {
  const at = new RegExp(`(?<![\\w$.])${key}\\s*:\\s*`).exec(read.mask);
  if (!at) return null;
  const from = at.index + at[0].length;
  let depth = 0;
  let end = from;
  for (; end < read.mask.length; end++) {
    const c = read.mask[end]!;
    if (/[([{]/.test(c)) depth++;
    else if (/[)\]}]/.test(c) && --depth < 0) break;
    else if (depth === 0 && (c === "," || c === ";")) break;
  }
  const value = read.code.slice(from, end).trim();
  const parts = value.match(
    /"[^"\n]*"|'[^'\n]*'|`[^`]*`|\/(?:\\.|[^/\\\n])+\/[a-z]*|\.\.\.[\w.$]+/g,
  );
  return parts ? parts.map((part) => part.replace(/^["'`]|["'`]$/g, "")) : value ? [value] : [];
}

/** What the change to a test runner's settings does to which tests run, one clause each. */
export function runnerSettings(
  path: string,
  before: string,
  after: string,
): { red: string[]; look: string[] } {
  const red: string[] = [];
  const look: string[] = [];
  if (!CONFIG.test(path) || after === "" || before === after) return { red, look };
  const was = own(path, before);
  const now = own(path, after);
  if (NO_TESTS.test(now.mask) && !NO_TESTS.test(was.mask))
    red.push(`lets a run with no tests pass in ${path}`);
  const list = (values: string[]) =>
    `${values.slice(0, 3).join(", ")}${values.length > 3 ? ` (+${values.length - 3} more)` : ""}`;
  for (const key of LEAVES_OUT) {
    const had = named(was, key) ?? [];
    const more = (named(now, key) ?? []).filter(
      (value) => !had.includes(value) && !USUAL.test(value),
    );
    if (more.length > 0) look.push(`leaves tests out in ${path} (${key}: ${list(more)})`);
  }
  for (const key of RUNS_ONLY) {
    const has = named(now, key);
    const had = named(was, key);
    // New settings say what to run for the first time. Settings that were there narrow, unless all they had is still in them.
    if (!has || before === "" || (had && had.every((value) => has.includes(value)))) continue;
    look.push(`changes which tests run in ${path} (${key}: ${list(has)})`);
  }
  return { red, look };
}

/** Left out in every project: nothing of its own is in there. */
const USUAL =
  /node_modules|(?:^|[/*])(?:dist|build|coverage|\.git|\.next|\.cache|\.output)(?:[/*]|$)|Defaults?\.exclude/;
