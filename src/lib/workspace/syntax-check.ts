/**
 * Parse-level checks for the files the HTML/CSS preview cannot run.
 *
 * `preview-check.ts` catches broken markup and real runtime errors from the
 * preview iframe, but only for `.html`/`.css`. Everything else — the bulk of a
 * real project — reached the user unverified. A parse is not a type check, but
 * it catches the edit that could never have run: an unbalanced brace, a JSX tag
 * that never closes, a truncated import.
 *
 * Lezer is already in the tree (CodeMirror's JS language support) and is a pure
 * ES module, so the same checker runs in the agent loop on the server and in
 * the store on the client.
 */
import { PARSE_MS, parseScript, type Tree } from "../parser/lezer.ts";
import { stretch } from "../security/time-limit.ts";
import type { ParseCheck } from "./ts-parse.ts";

type SyntaxNode = Tree["topNode"];
type TreeCursor = ReturnType<Tree["cursor"]>;

/** Beyond this a parse stops being worth the latency on every staged edit. */
const MAX_PARSE_CHARS = 400_000;
const MAX_ISSUES = 4;

const SCRIPT_EXT = /\.(m|c)?(j|t)sx?$/i;
const JSON_EXT = /\.jsonc?$/i;

export function isScriptPath(path: string): boolean {
  return SCRIPT_EXT.test(path);
}

export function isJsonPath(path: string): boolean {
  return JSON_EXT.test(path);
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\n") starts.push(i + 1);
  }
  return starts;
}

function lineAt(starts: number[], pos: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

const TS_EXT = /\.(m|c)?tsx?$/i;
/** White space within a line, for after a `^`: the empty lines before it are then not read again. */
export const INDENT = String.raw`[^\S\r\n\u2028\u2029]*`;
/** `declare module "x" {`: an ambient module named by a string, with a body. */
const STRING_MODULE = new RegExp(
  String.raw`^(${INDENT}(?:export\s+)?(?:declare\s+)?module\s+)((["'])[^"'\n]*\3)(?=\s*\{)`,
  "gm",
);
/** `declare module "*.svg";`: the same without one. */
const BARE_STRING_MODULE = new RegExp(
  String.raw`^(${INDENT}(?:export\s+)?declare\s+module\s+)((["'])[^"'\n]*\3)(?=\s*;|[ \t]*$)`,
  "gm",
);
/** `typeof import("./main")`: a module's type, in a type position. */
const TYPEOF_IMPORT = /\b(typeof\s+)(import\s*\(\s*(["'])[^"'\n]*\3\s*\))/g;
/** `(x): x is T =>`: a type predicate as a return type (Lezer reads it only on a `function`). */
const TYPE_PREDICATE = /(\)\s*:\s*)((?:asserts\s+)?(?:[A-Za-z_$][\w$]*|this)\s+is)(?=\s)/g;

/**
 * Lezer's TypeScript grammar takes only an identifier after `module`, and
 * always a body, so the ambient module declarations every `.d.ts` and module
 * augmentation use (`declare module "@tanstack/react-router" {`,
 * `declare module "*.svg";`) parse as errors; so does `typeof import("x")`.
 * Each is swapped for an identifier of the same length (and a bodiless module
 * gets `{}`), on the same line, so the lines reported stay exact and an error
 * anywhere else is still found. An arrow function's type predicate,
 * `(x): x is T =>`, keeps its type with `x is` blanked to spaces.
 */
function withIdentifierNames(text: string): string {
  const name = (quoted: string) => "_".repeat(quoted.length);
  return text
    .replace(STRING_MODULE, (_all, head: string, quoted: string) => `${head}${name(quoted)}`)
    .replace(
      BARE_STRING_MODULE,
      (_all, head: string, quoted: string) => `${head}${name(quoted)} {}`,
    )
    .replace(TYPEOF_IMPORT, (_all, head: string, call: string) => `${head}${name(call)}`)
    .replace(
      TYPE_PREDICATE,
      (_all, head: string, subject: string) => `${head}${" ".repeat(subject.length)}`,
    );
}

/**
 * In JSX children, braces holding nothing or only a comment are valid (an
 * empty expression, the usual way to write a comment in JSX), but Lezer's
 * grammar wants an expression there: it marks an error before the closing
 * brace, and its recovery can carry the error into the lines after. True for
 * an error node inside a JSXEscape with only whitespace or comments between
 * the opening brace and it, and the closing brace next.
 */
function isEmptyJsxExpression(text: string, node: SyntaxNode): SyntaxNode | null {
  const escape = node.parent;
  if (escape?.name !== "JSXEscape" || !/^\s*\}/.test(text.slice(node.from))) return null;
  return onlyComments(text.slice(escape.from + 1, node.from)) ? escape : null;
}

/** Whether there is nothing but white space and whole block comments in `text`. */
function onlyComments(text: string): boolean {
  let at = 0;
  for (;;) {
    const next = text.slice(at).search(/\S/);
    if (next < 0) return true;
    const end = text.startsWith("/*", at + next) ? text.indexOf("*/", at + next + 2) : -1;
    if (end < 0) return false;
    at = end + 2;
  }
}

/** Parsing again to fill empty JSX expressions stops after this many times, or this much text. */
const MAX_FILLS = 200;
const MAX_FILL_CHARS = 4_000_000;
/** Until this much text was read, one is filled at a time. */
const SINGLY_CHARS = 500_000;

/**
 * Parses `text`, filling each empty JSX expression with a `0` right after
 * its opening brace (found in the tree, so never an object literal) and
 * parsing again. No line break is added, so every line keeps its number.
 *
 * What the parser makes of the rest can depend on one, so they are filled one at a time. In a long
 * file, or one with many, that would take too long: there, where the parser left the braces at the
 * error and read on as if they had held an expression, the empty ones after it are filled as well.
 * `filled` is false where that came to no end: there may be empty ones left.
 */
function parseFillingEmptyJsx(
  path: string,
  text: string,
): { tree: Tree; whole: boolean; text: string; filled: boolean } {
  const time = stretch(PARSE_MS);
  const rounds = Math.min(MAX_FILLS, MAX_FILL_CHARS / text.length);
  let source = text;
  for (let round = 0; ; round += 1) {
    const { tree, whole } = parseScript(path, source, time);
    if (round >= rounds || !whole) return { tree, whole, text: source, filled: false };
    let next = "";
    let at = 0;
    const cursor = tree.cursor();
    do {
      const escape = cursor.type.isError ? isEmptyJsxExpression(source, cursor.node) : null;
      if (!escape || escape.from < at) continue;
      next += `${source.slice(at, escape.from + 1)}0`;
      at = escape.from + 1;
      if (escape.to !== cursor.from || (round + 1) * text.length < SINGLY_CHARS) break;
    } while (cursor.next());
    if (at === 0) return { tree, whole, text: source, filled: true };
    source = next + source.slice(at);
  }
}

/**
 * Whether the error is a quote left open on the line before: Lezer ends such a string after the
 * line break, and marks the error there.
 */
function afterOpenQuote(text: string, error: TreeCursor): boolean {
  if (error.from !== error.to || text[error.from - 1] !== "\n") return false;
  const before = error.node.prevSibling;
  return before?.name === "String" && before.to === error.from;
}

/**
 * Parse errors, one per line at most.
 *
 * Lezer recovers and carries on, so a single mistake often yields a run of
 * adjacent error nodes; reporting each one would bury the real cause.
 *
 * Lezer does not know all of TypeScript. When it finds errors, or did not get
 * to the end of a file with many empty JSX expressions, and `confirm` is given
 * (TypeScript's own parser, see ts-parse.ts), that has the last word: its
 * errors, or none, unless it has no opinion on the file.
 */
export function scriptIssues(path: string, text: string, confirm?: ParseCheck): string[] {
  const { found, sure } = lezerIssues(path, text);
  if (!confirm || (found.length === 0 && sure)) return found;
  return confirm(path, text) ?? found;
}

function lezerIssues(path: string, text: string): { found: string[]; sure: boolean } {
  const none = { found: [], sure: true };
  if (!text.trim()) return none;
  if (text.length > MAX_PARSE_CHARS) return none;
  let parsed;
  try {
    parsed = parseFillingEmptyJsx(path, TS_EXT.test(path) ? withIdentifierNames(text) : text);
  } catch (error) {
    const found = [error instanceof Error ? error.message.slice(0, 160) : "parse error"];
    return { found, sure: true };
  }
  const { tree, whole, filled } = parsed;
  // Positions are in the parsed text: the same lines, a few characters longer.
  const starts = lineStarts(parsed.text);
  const lines = new Set<number>();
  let sure = true;
  const cursor = tree.cursor();
  do {
    if (!cursor.type.isError) continue;
    // From an empty JSX expression on, the errors may be Lezer's and not the file's.
    sure = filled || !isEmptyJsxExpression(parsed.text, cursor.node);
    if (!sure) break;
    // Where the parser ran out of time, what stood open there is no mistake of the file.
    if (whole || cursor.from < tree.length)
      lines.add(
        lineAt(starts, afterOpenQuote(parsed.text, cursor) ? cursor.from - 1 : cursor.from),
      );
  } while (cursor.next());
  const sorted = [...lines].sort((a, b) => a - b);
  const found = sorted.slice(0, MAX_ISSUES).map((line) => `parse error at line ${line}`);
  if (sorted.length > MAX_ISSUES) found.push(`+${sorted.length - MAX_ISSUES} more parse errors`);
  return { found, sure };
}

/**
 * Strip comments and trailing commas, leaving string contents untouched.
 *
 * `tsconfig.json` and friends are JSONC in practice, so a bare `JSON.parse`
 * would report every commented config as broken. A scanner rather than a regex
 * because `"http://example.com"` must not lose half its value.
 */
export function stripJsonc(text: string): string {
  let out = "";
  let i = 0;
  let inString = false;
  while (i < text.length) {
    const ch = text[i]!;
    if (inString) {
      out += ch;
      if (ch === "\\" && i + 1 < text.length) {
        out += text[i + 1];
        i += 2;
        continue;
      }
      if (ch === '"') inString = false;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  // A trailing comma before `}` or `]` is legal in JSONC and in tsconfig.
  return out.replace(/,(\s*[}\]])/g, "$1");
}

export function jsonIssues(text: string): string[] {
  if (!text.trim()) return [];
  try {
    JSON.parse(text);
    return [];
  } catch {
    // Fall through: the document may simply be JSONC.
  }
  try {
    JSON.parse(stripJsonc(text));
    return [];
  } catch (error) {
    const raw = error instanceof Error ? error.message : "invalid JSON";
    return [raw.replace(/\s+/g, " ").slice(0, 160)];
  }
}
