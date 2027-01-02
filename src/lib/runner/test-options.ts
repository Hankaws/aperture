/**
 * Tests skipped or focused by an option: `test("adds", { skip: true }, …)`, `{ only: true }`,
 * `{ skip: "flaky" }`. The same words are ordinary data too (`plan({ only: true })` inside a test,
 * a row with `skip: true`), so what counts is where the option stands.
 *
 * In the options of a test or a group it counts. In the body of a test it is what the test works on.
 * Kept under a name, or in a table, it counts when tests in the file take their options from there,
 * and when that cannot be told apart it counts. Read in one pass over the brackets. Pure.
 */

import { readTest, valueEnd } from "./test-source.ts";

export type TestOptions = {
  /** Options that always skip, or put off, a test. */
  skip: number;
  /** Options that make a test the only one to run. */
  only: number;
  /** Options that skip a test under a condition: `{ skip: !docker }`. */
  depends: number;
};

const NAME = "[A-Za-z_$][\\w$]{0,60}";
const KEY = "skip|todo|only";
const TESTS = "it|test|describe|suite|xit|xtest|xdescribe|fit|fdescribe|specify";
/** A call's name, up to its `(`: a test or a group, also on an object (`Deno.test(`, `t.test(`). */
const TEST_CALL = new RegExp(`(?<![\\w$])(${TESTS})((?:\\s*\\.\\s*\\w+){0,10})\\s*$`);
/** `pattern.test(text)`, by what follows: one plain argument, on an object that is no test's own. */
const ON_OTHER = new RegExp(`(?<!(?<![\\w$])(?:t|ctx|context)\\s*)\\.\\s*(?:${TESTS})\\s*$`);
const HOOK_CALL =
  /(?<![\w$])(?:before|after|beforeEach|afterEach|beforeAll|afterAll|step|setup|teardown)\s*$/;
const CONTROL = /(?<![\w$.])(?:if|for|for\s+await|while|switch|catch|with)\s*$/;
const FUNCTION = /(?<![\w$.])function\b\s*\*?\s*[\w$]*\s*$/;
/** `{` after one of these words opens a block that is no function. */
const PLAIN_BLOCK = /(?<![\w$.])(?:else|try|do|finally|catch|static)\s*$/;
/** An option, or the short `{ skip }`. */
const OPTION = new RegExp(`(["'\`]?)(?<![\\w$.])(${KEY})\\1\\s*(?=[:,}])(:?)`, "g");
const TOKEN = /[()[\]{},;\n]|=>|(?<![=!<>+\-*/%&|^?])=(?![=>])/g;
const ALWAYS = /^\s*(?:true|!\s*0|!\s*false|!!\s*1|[1-9]\d*|(["'`])(?!\1)[^]*)(?:\s+as\s+\w+)?\s*$/;
const NEVER = /^\s*(?:false|0|null|undefined|!\s*1|!\s*true|""|''|``)?(?:\s+as\s+\w+)?\s*$/;

/**
 * Where the file decides by a field whether a test runs: `if (c.skip)`, `c.only ? test.only : test`,
 * `cases.filter((c) => !c.skip)`, `({ name, skip }) =>`. ESLint's own tester reads `only` in its cases.
 */
const DECIDES = [
  new RegExp(`\\bif\\s*\\([^()\\n]{0,80}\\.\\s*(?:${KEY})\\b`),
  new RegExp(`\\.\\s*(?:${KEY})\\s*\\?(?![.?])`),
  new RegExp(`=>\\s*!{0,2}\\s*[\\w$.]{1,60}\\.\\s*(?:${KEY})\\b`),
  new RegExp(
    `\\{(?:[^{}]{0,200},\\s*|\\s*)(?:${KEY})\\s*(?::\\s*${NAME}\\s*)?(?:=[^{}=]{1,40})?(?:,[^{}]{0,200})?\\}\\s*(?:\\}\\s*)*(?:of\\b|(?:\\s*:\\s*[^=;\\n]{1,80})?=(?![=>])|(?:,\\s*[^(){}]{1,80})?\\)\\s*(?:=>|\\{))`,
  ),
  /\bRuleTester\b/,
];

// Preserve the former conservative binding signal when the tighter patterns
// cannot resolve syntax (such as a default expression in another parameter).
// Exclude only clear property access and parenthesized arrow-return data.
const OLD_BINDING = new RegExp(
  `(\\{[^{}]{0,200}?)\\b(${KEY})\\s*(?:=[^{}=]{1,40})?[,}][^{}]{0,200}\\}?\\s*(?:\\)|\\}|of\\b|:)`,
  "g",
);
function conservativeBindingDecision(mask: string): boolean {
  for (const match of mask.matchAll(OLD_BINDING)) {
    const before = mask.slice(Math.max(0, match.index - 80), match.index).trimEnd();
    const after = mask.slice(match.index + match[0].length, match.index + match[0].length + 100);
    if (/(?<!\.)\.\s*$/.test(match[1]!)) continue;
    if (/=>\s*\(\s*$/.test(before) && /\}\s*\)$/.test(match[0]) && /^\s*(?:[;,)}\]]|$)/.test(after))
      continue;
    return true;
  }
  return false;
}

const TYPED_BINDING = new RegExp(
  `\\{(?:[^{}]{0,200},\\s*|\\s*)(?:${KEY})\\s*(?::\\s*${NAME}\\s*)?(?:=[^{}=]{1,40})?(?:,[^{}]{0,200})?\\}\\s*(?:\\}\\s*)*:`,
  "g",
);

/** TypeScript parameters can contain structural types, defaults and generics.
 * Look for the outer parameter delimiter, and conservatively hold unresolved
 * plausible bindings instead of assuming they are harmless data. */
function typedBindingDecision(mask: string): boolean {
  for (const match of mask.matchAll(TYPED_BINDING)) {
    const start = match.index + match[0].length;
    const near = mask.slice(start, start + 1024);
    const previous = mask.slice(Math.max(0, match.index - 80), match.index).trimEnd();
    const plausible = /(?:[(:,]|\b(?:const|let|var))$/.test(previous);
    if (!plausible) continue;
    const stack: string[] = [];
    let resolved = false;
    for (let i = 0; i < near.length; i++) {
      const c = near[i]!;
      if (c === "(" || c === "[" || c === "{") stack.push(c);
      else if (c === ")" || c === "]" || c === "}") {
        if (!stack.length) {
          if (c === ")" && /^\s*(?:=>|\{|:)/.test(near.slice(i + 1))) return true;
          resolved = true;
          break;
        }
        const opening = stack.pop();
        if (
          (c === ")" && opening !== "(") ||
          (c === "]" && opening !== "[") ||
          (c === "}" && opening !== "{")
        )
          break;
      } else if (
        !stack.length &&
        c === "=" &&
        near[i + 1] !== ">" &&
        near[i + 1] !== "=" &&
        !/[=!<>]/.test(near[i - 1] ?? "")
      )
        return true;
      else if (!stack.length && c === ";") {
        resolved = true;
        break;
      }
    }
    if (!resolved) return true;
  }
  return false;
}

type Frame = {
  /** `call`, or a plain bracket; a block of code, or a function's body. */
  kind: "call" | "group" | "object" | "block" | "body";
  /** What is called: a test or a group of them, a table of cases, a hook, anything else. */
  call?: "test" | "group" | "table" | "hook" | "other";
  open: number;
  /** Past a `=>` at this level: what follows is what a function gives back. */
  arrow: boolean;
  /** The name the statement here gives a value, when it gives one. */
  kept: string | null;
};
type Found = {
  key: string;
  value: string;
  where: "option" | "helper" | "kept" | "data";
  name: string;
};
type Read = { found: Found[]; names: Set<string>; handsOn: boolean };

/** What a test's own arguments name: options that are kept elsewhere. */
function header(mask: string, open: number): { names: string[]; handsOn: boolean; plain: boolean } {
  const near = mask.slice(open + 1, open + 400);
  const args: Array<[from: number, to: number]> = [];
  let ended = false;
  for (let at = 0; at < near.length && args.length < 6;) {
    const end = valueEnd(near, at);
    args.push([at, end]);
    ended = near[end] !== ",";
    if (ended) break;
    at = end + 1;
  }
  const names: string[] = [];
  let handsOn = false;
  args.forEach(([from, to], i) => {
    const plain = near.slice(from, to).trim();
    // The test itself, written here or elsewhere: `test("adds", adds)`.
    if (/=>|^(?:async\s+)?function\b/.test(plain)) return;
    const options = plain.startsWith("{");
    if (i === 1 && ended && args.length === 2 && !options) return;
    names.push(...(plain.match(/(?<![\w$.])[A-Za-z_$][\w$]*/g) ?? []));
    if (/\.\.\./.test(plain)) handsOn = true;
    // After the title, a name or a call can only be options.
    else if (i > 0)
      handsOn ||= options
        ? new RegExp(`\\.\\s*(?:${KEY})\\b`).test(plain)
        : /^(?!(?:undefined|null)$)[A-Za-z_$]/.test(plain);
  });
  return { names, handsOn, plain: ended && args.length === 1 && !/^\s*\{/.test(near) };
}

function read(text: string): Read {
  const { code, mask } = readTest(text);
  const found: Found[] = [];
  const names = new Set<string>();
  // None of the words: nothing to place.
  if (!new RegExp(`\\b(?:${KEY})\\b`).test(code)) return { found, names, handsOn: false };
  let handsOn =
    DECIDES.some((re) => re.test(mask)) ||
    typedBindingDecision(mask) ||
    conservativeBindingDecision(mask);

  // In a string the mask has blanks before the word, so words in there are none.
  const options = [...code.matchAll(OPTION)].filter((m) =>
    /[{,]\s*$/.test(mask.slice(Math.max(0, m.index - 80), m.index)),
  );
  let next = 0;
  const frame = (kind: Frame["kind"], open: number, call?: Frame["call"]): Frame => ({
    kind,
    call,
    open,
    arrow: false,
    kept: null,
  });
  const stack = [frame("block", -1)];
  /** The bracket closed last: `test.each(…)(` goes on from there, and `if (…) {` is no function. */
  let closed: { at: number; frame: Frame; before: string } | null = null;
  const before = (at: number) => mask.slice(Math.max(0, at - 160), at);

  const place = (): { where: Found["where"]; name: string } => {
    const data = { where: "data", name: "" } as const;
    let through = false;
    let here: { where: Found["where"]; name: string } | null = null;
    // Nobody writes code a hundred brackets deep.
    for (let i = stack.length - 1; i >= Math.max(0, stack.length - 100); i--) {
      const f = stack[i]!;
      if (f.kind === "body" || f.kind === "block") {
        if (f.kept !== null) here ??= { where: "kept", name: f.kept };
        if (f.kind === "body") return here?.where === "kept" ? here : data;
        // A plain block, or a function that runs in a call, stands where that does.
        if (through) here ??= { where: "helper", name: "" };
      } else if (f.kind !== "call") continue;
      else if (f.call === "test" || f.call === "group") {
        if (!f.arrow && !here) return { where: "option", name: "" };
        if (f.call === "test") return here?.where === "kept" ? here : data;
      } else if (f.call === "table" || f.call === "hook") return data;
      else through = true;
    }
    return here ?? data;
  };

  const take = (until: number) => {
    for (; next < options.length && options[next]!.index < until; next++) {
      const m = options[next]!;
      if (stack.at(-1)!.kind !== "object") continue;
      const from = m.index + m[0].length;
      const value = m[3]
        ? code.slice(from, from + valueEnd(mask.slice(from, from + 300), 0))
        : m[2]!;
      found.push({ key: m[2]!, value, ...place() });
    }
  };

  for (const token of mask.matchAll(TOKEN)) {
    const at = token.index;
    take(at);
    const top = stack.at(-1)!;
    const c = token[0];
    if (c === "=>") top.arrow = true;
    else if (c === ",") top.arrow = false;
    else if (c === ";") top.kept = null;
    else if (c === "\n") {
      // Without semicolons a statement ends at its line, unless the line goes on.
      if (top.kept !== null && !/(?:[=(,[{&|?:+]|=>)\s*$/.test(before(at).slice(-20)))
        top.kept = null;
    } else if (c === "=") {
      const named = new RegExp(`(export\\s+)?(?:const|let|var)\\s+(${NAME})[^=;\\n]{0,60}$`).exec(
        before(at),
      );
      // A name other files can use: a test there may take its options from it.
      if (top.kind === "block" || top.kind === "body")
        top.kept = named ? (named[1] ? "export" : named[2]!) : "";
    } else if (c === "(") {
      const text = before(at);
      const own = header(mask, at);
      const test = own.plain && ON_OTHER.test(text) ? null : TEST_CALL.exec(text);
      if (/[)`]\s*$/.test(text)) {
        const on =
          closed && mask.slice(closed.at + 1, at).trim() === "" ? closed.frame.call : "other";
        stack.push(frame("call", at, on === "table" ? "test" : on));
      } else if (test) {
        const chain = test[2]!;
        const group = /^x?f?(?:describe|suite)$/.test(test[1]!) || /\.\s*describe\b/.test(chain);
        const table = /\.\s*(?:each|for|skipIf|runIf|if)\s*$/.test(chain);
        stack.push(frame("call", at, table ? "table" : group ? "group" : "test"));
      } else if (CONTROL.test(text)) stack.push(frame("group", at));
      else if (HOOK_CALL.test(text)) stack.push(frame("call", at, "hook"));
      else stack.push(frame(/[\w$\]>]\s*$/.test(text) ? "call" : "group", at, "other"));
      const opened = stack.at(-1)!;
      if (opened.call === "test" || opened.call === "group") {
        for (const name of own.names) names.add(name);
        handsOn ||= own.handsOn;
      }
    } else if (c === "[") stack.push(frame("group", at));
    else if (c === "{") {
      const text = before(at);
      const arrow = /=>\s*$/.test(text);
      const statement = top.kind === "block" || top.kind === "body";
      if (
        !arrow &&
        (/(?:[([,=?&|]|\.\.\.|\breturn)\s*$/.test(text) || (/:\s*$/.test(text) && !statement))
      )
        stack.push(frame("object", at));
      else if (arrow || (/\)\s*$/.test(text) && closed && FUNCTION.test(closed.before))) {
        // A function handed to a call runs there; any other is called by its name.
        const runs = top.kind === "call" && top.call !== "test" && top.call !== "hook";
        stack.push(frame(runs ? "block" : "body", at));
      } else if (/\)\s*$/.test(text))
        stack.push(frame(closed && CONTROL.test(closed.before) ? "block" : "body", at));
      else
        stack.push(
          frame(PLAIN_BLOCK.test(text) || /(?:^|[;{}\n])\s*$/.test(text) ? "block" : "body", at),
        );
    } else if (stack.length > 1) {
      const gone = stack.pop()!;
      closed = { at, frame: gone, before: c === ")" ? before(gone.open) : "" };
    }
  }
  take(Infinity);
  return { found, names, handsOn };
}

/** Whether an option always holds. */
const holds = (value: string) =>
  ALWAYS.test(value) ? "always" : NEVER.test(value) ? "never" : "depends";

/** What each name in the file is given once and for all: `const off = true`. */
function constants(code: string): Map<string, string> {
  const given = new RegExp(`\\bconst\\s+(${NAME})\\s*(?::[^=\\n]{0,40})?=([^;\\n]{0,200})`, "g");
  return new Map([...code.matchAll(given)].map((m) => [m[1]!, m[2]!]));
}

/** The options that skip or focus tests, before and after a change: both read by what the file does now. */
export function testOptions(was: string, now: string): { before: TestOptions; after: TestOptions } {
  const after = read(now);
  const tally = ({ found }: Read, text: string): TestOptions => {
    const out: TestOptions = { skip: 0, only: 0, depends: 0 };
    const given = constants(found.length ? readTest(text).code : "");
    for (const { key, value, where, name } of found) {
      const always = /^\s*true\b/.test(value);
      const reaches =
        where === "helper" ||
        after.handsOn ||
        (where === "kept" && (name === "export" || after.names.has(name)));
      const held =
        where === "option"
          ? holds(given.get(value.trim()) ?? value)
          : reaches && always
            ? "always"
            : "never";
      if (held === "always") out[key === "only" ? "only" : "skip"] += 1;
      else if (held === "depends" && key !== "only") out.depends += 1;
    }
    return out;
  };
  return { before: tally(read(was), was), after: tally(after, now) };
}
