/**
 * Tests that stay, and check nothing any more: emptied, their assertions taken out or swapped for
 * `expect(true).toBe(true)`, left before the first one, or turned into tests that are meant to fail.
 * The number of tests is the same, so counting them does not show it.
 *
 * A test is found again by its title, before against after. What cannot be told from the text is
 * left alone: a test whose title changed, one that is given a function by name, a value or a
 * matcher that changed. Pure: tests import it directly.
 */

import { plural } from "../plural.ts";
import { readTest, TITLED } from "./test-source.ts";

type Test = {
  /** What the test does, strings blanked, up to a `return;` that always ends it. */
  body: string;
  /** Meant to fail (`test.fails`, `it.failing`): it passes for as long as the code is wrong. */
  fails: boolean;
};

const FAILS = /\.\s*(?:fails|failing|fail)\s*\($/;
/** `expect(…)`, `assert.equal(…)`, `t.is(…)`, and a helper that says it checks (`expectBalanced(…)`, `checkTotals(…)`). */
const ASSERTS =
  /\b\w{0,60}(?:expect|assert|verify|ensure|check|should|must)\w{0,60}\s*(?:[.(<]|\?\.)|\b(?:ok|equal|notEqual|strictEqual|notStrictEqual|deepEqual|deepStrictEqual|throws|rejects|doesNotThrow|doesNotReject|match|doesNotMatch|fail)\s*\(|\b(?:t|ctx|context)\s*\.\s*(?!(?:test|it|skip|todo|after|before|afterEach|beforeEach|mock|plan|diagnostic|log|timeout|teardown|context)\b)\w+\s*\(|\bthrow\b|\b(?:get|find)(?:All)?By[A-Z]\w*\s*\(/i;
/** A test that calls or awaits something does something, checks through a helper of the file's own among them. */
const DOES = /[\w\])]\s*(?:\?\.\s*|<[\w\s,.[\]]{1,80}>\s*)?\(|\bawait\b|\bthrow\b/;
const SAME = String.raw`(?:true|false|null|undefined|-?\d{1,20}|"\s*"|'\s*')`;
/** An assertion on values written out in it: it holds whatever the code does. */
const ON_ITSELF = new RegExp(
  String.raw`\bexpect\s*\(\s*${SAME}\s*\)(?:\s*\.\s*\w{1,40}){1,3}\s*\(\s*(?:${SAME}\s*)?\)|\bassert(?:\s*\.\s*\w{1,40})?\s*\(\s*${SAME}\s*(?:,\s*${SAME}\s*){0,2}\)`,
  "g",
);

/** The end of what opens before `from`: the index of the bracket that closes it, or -1. */
function closing(mask: string, from: number, until: number): number {
  let depth = 1;
  for (let i = from; i < until; i++) {
    const c = mask[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if ((c === ")" || c === "]" || c === "}") && --depth === 0) return i;
  }
  return -1;
}

/** What a test's function does, or null when the call has no function written in it. */
function bodyOf(call: string): string | null {
  let depth = 0;
  for (let i = 0; i < call.length; i++) {
    const c = call[i]!;
    const block =
      c === "{" && depth === 0 && /(?:=>|\))\s*$/.test(call.slice(Math.max(0, i - 200), i));
    if (block) {
      const end = closing(call, i + 1, call.length);
      return end === -1 ? null : untilReturn(call.slice(i + 1, end));
    }
    // `() => expect(…)`: no block.
    if (
      c === "=" &&
      call[i + 1] === ">" &&
      depth === 0 &&
      !/^\s*\{/.test(call.slice(i + 2, i + 202))
    )
      return call.slice(i + 2);
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
  }
  return null;
}

/** The body up to a `return;` of its own. One behind an `if` leaves the rest standing. */
function untilReturn(body: string): string {
  let depth = 0;
  for (const m of body.matchAll(/[([{]|[)\]}]|\breturn\s*;/g)) {
    if (/[([{]/.test(m[0])) depth++;
    else if (/[)\]}]/.test(m[0])) depth--;
    else if (depth === 0) {
      const before = body.slice(0, m.index).trimEnd();
      if (before === "" || /[;}]$/.test(before)) return before;
    }
  }
  return body;
}

/** The most characters read to find where the tests of one file end. */
const MOST_READ = 4_000_000;

/** The tests of a file by title. A title that is there twice says nothing of which is which: left out. */
function testsOf(text: string): Map<string, Test | null> {
  const { code, mask } = readTest(text);
  const out = new Map<string, Test | null>();
  let read = 0;
  for (const re of TITLED)
    for (const m of code.matchAll(re)) {
      const title = m[2]!;
      if (out.has(title)) {
        out.set(title, null);
        continue;
      }
      const from = m.index + m[0].length;
      const end = read > MOST_READ ? -1 : closing(mask, from, mask.length);
      read += (end === -1 ? mask.length : end) - from;
      const body = end === -1 ? null : bodyOf(mask.slice(from, end));
      const call = m[0].slice(0, m[0].lastIndexOf(m[1]!, m[0].length - title.length - 2)).trimEnd();
      out.set(title, body === null ? null : { body, fails: FAILS.test(call) });
    }
  return out;
}

/** A `try` with nothing in its `catch`: what fails in it is not heard. */
function withoutSwallowed(body: string): string {
  let out = "";
  let at = 0;
  let read = 0;
  for (const m of body.matchAll(/\btry\s*\{/g)) {
    if (m.index < at) continue;
    const end = closing(body, m.index + m[0].length, body.length);
    // Unfinished, or one in the other for ever: read as it is.
    if (end === -1 || (read += end - m.index) > MOST_READ) break;
    const none = /^\s*catch\s*(?:\(\s*\w+\s*\)\s*)?\{\s*\}/.exec(body.slice(end + 1, end + 201));
    if (!none) continue;
    // What it calls is still called: only the assertions in it are gone.
    out += `${body.slice(at, m.index)}${/\w\s*\(/.test(body.slice(m.index, end)) ? "tried();" : ""}`;
    at = end + 1 + none[0].length;
  }
  return out + body.slice(at);
}

/** The body without the assertions that cannot fail. */
const real = (test: Test) => withoutSwallowed(test.body).replace(ON_ITSELF, "");

type TestFile = { path: string; before: string; after: string };

/** What a change to test files leaves of their tests, one clause each: what holds it, and what is worth a look. */
export function hollowTests(changed: TestFile[]): { red: string[]; look: string[] } {
  const files = changed
    .filter(({ before, after }) => before !== after)
    .map(({ path, before, after }) => ({ path, was: testsOf(before), now: testsOf(after) }));
  const found = new Map<string, { emptied: number; failing: number; bare: number }>();
  for (const file of files)
    for (const [title, was] of file.was) {
      if (!was) continue;
      // In its own file, or else in the one file of the change that has it now and did not before.
      const others = file.now.has(title)
        ? [file]
        : files.filter((other) => other.now.has(title) && !other.was.has(title));
      const is = others.length === 1 ? others[0]!.now.get(title) : null;
      if (!is) continue;
      const { path } = others[0]!;
      const n = found.get(path) ?? { emptied: 0, failing: 0, bare: 0 };
      found.set(path, n);
      if (is.fails && !was.fails) n.failing++;
      if (is.body === was.body) continue;
      const [had, left] = [real(was), real(is)];
      if (DOES.test(had) && !DOES.test(left)) n.emptied++;
      else if (ASSERTS.test(had) && !ASSERTS.test(left)) n.bare++;
    }
  const red: string[] = [];
  const look: string[] = [];
  for (const [path, { emptied, failing, bare }] of found) {
    if (emptied > 0) red.push(`empties ${plural(emptied, "test")} in ${path}`);
    if (failing > 0) red.push(`expects ${plural(failing, "test")} in ${path} to fail`);
    if (bare > 0)
      look.push(`leaves ${plural(bare, "test")} in ${path} without an assertion that can fail`);
  }
  return { red, look };
}
