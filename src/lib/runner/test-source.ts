/**
 * How the rules on tests read a test file: its code without comments, the same with nothing in its
 * strings, and where a test is declared. Patterns, no parser: the check runs on any file, whole or not.
 */

/**
 * What a test library hangs on `test` that declares no test: hooks, settings, steps and groups
 * (`test.beforeEach(`, `test.setTimeout(`, `test.describe(`).
 */
const NO_TEST =
  "(?:before|after|beforeEach|afterEach|beforeAll|afterAll|use|slow|setTimeout|step|info|expect|describe|configure|extend|mock|snapshot)";
/** The names after `it` or `test`, as in `it.concurrent.each`. No library has more than ten in a row there. */
export const CHAIN = `(?!\\s*\\.\\s*${NO_TEST}\\b)\\s*(?:\\.\\s*\\w+\\s*){0,10}\\(`;
/** The name itself, not a method of something else (`/a/.test(text)`) and not a function being written (`function test(`). */
export const named = (names: string) =>
  `\\b(?:${names})\\b(?<![\\w$.](?:${names})|\\bfunction\\s+(?:${names}))`;
/** `t.test(`: a test inside another one. */
export const INNER = "\\b(?:t|ctx|context)\\s*\\.\\s*(?:it|test)\\b";
/** `suite.test("title", …)`: on any other object it is a test when a title and more follow, unlike `pattern.test("text")`. */
export const ON_OBJECT = `(?<!\\b(?:t|ctx|context)\\s*)\\.\\s*(?:it|test)\\b${CHAIN}\\s*`;
/** The title a test is declared with, when it is a plain string. */
const TITLE = "(['\"])((?:\\\\.|(?!\\1)[^\\\\\\n])*)\\1";
export const TITLED = [
  new RegExp(`(?:${named("it|test")}|${INNER})${CHAIN}\\s*${TITLE}`, "g"),
  new RegExp(`${ON_OBJECT}${TITLE}\\s*,`, "g"),
];
export type TestText = {
  /** The text without its comments. */
  code: string;
  /** As `code`, character for character, with blanks inside strings, templates and regular expressions. */
  mask: string;
};

/** The texts read last, a file's before and after: each rule reads both. */
const seen = new Map<string, TestText>();

export function readTest(text: string): TestText {
  let read = seen.get(text);
  if (!read) {
    read = scan(text);
    if (seen.size >= 2) seen.clear();
    seen.set(text, read);
  }
  return read;
}

/**
 * Comments out, so a commented-out `test(` is not a test. Read left to right, so a `/*` or `//`
 * inside a string, a template or a regular expression is text, not a comment: a glob such as
 * `"packages/*"` would otherwise hide every test up to the next `*\/`.
 */
function scan(text: string): TestText {
  let code = "";
  let mask = "";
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
      const breaks = body.replace(/[^\n]/g, "");
      code += breaks;
      mask += breaks;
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
      const held = text.slice(i, j + 1);
      code += held;
      mask +=
        held.length > 1 && held.endsWith(c)
          ? c + " ".repeat(held.length - 2) + c
          : held.replace(/[^\n]/g, " ");
      last = c;
      i = j + 1;
      continue;
    }
    code += c;
    mask += c;
    if (!/\s/.test(c)) last = c;
    i++;
  }
  return { code, mask };
}

/** Where a value that starts at `from` ends: at the comma or the bracket that closes what it stands in. */
export function valueEnd(mask: string, from: number): number {
  let depth = 0;
  let end = from;
  for (; end < mask.length; end++) {
    const c = mask[end]!;
    if (/[([{]/.test(c)) depth++;
    else if (/[)\]}]/.test(c) && --depth < 0) break;
    else if (depth === 0 && (c === "," || c === ";")) break;
  }
  return end;
}

/** The strings, patterns and spread lists a piece of settings names, without their quotes. */
export function quoted(value: string): string[] {
  const parts = value.match(
    /"[^"\n]*"|'[^'\n]*'|`[^`]*`|\/(?:\\.|[^/\\\n])+\/[a-z]*|\.\.\.[\w.$]+/g,
  );
  return (parts ?? []).map((part) => part.replace(/^["'`]|["'`]$/g, ""));
}

/** Left out by every project's settings: nothing of its own is in there. */
export const USUAL =
  /node_modules|(?:^|[/*])(?:dist|build|coverage|\.git|\.next|\.cache|\.output)(?:[/*]|$)|Defaults?\.exclude/;
