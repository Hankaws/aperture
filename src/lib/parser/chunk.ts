/**
 * What a file declares, and the file cut at its declarations.
 *
 * Read line by line, by keyword and indentation, not parsed: the editor does this for a whole
 * project at once, and a search for many files in one step. `chunk.test.ts` holds it against
 * the real parser on this project's own source.
 */
import { languageFromPath } from "./language.ts";
import type { SymbolKind } from "@/lib/workspace/types";

export type Declaration = {
  name: string;
  kind: SymbolKind;
  /** Its first line, without the comment above it, and its last. */
  line: number;
  endLine: number;
  /** How many other declarations it is inside of. */
  depth: number;
};

/** A part of a file. Its name is what it declares, or empty for the code around the declarations. */
export type Passage = { name: string; startLine: number; endLine: number };

/** A line longer than this is generated code or data; only its start is read. */
const LINE_READ = 400;
/** A passage longer than this many lines is cut, so one long function is not one answer. */
const LONGEST = 60;
/** Neighbours shorter than this many lines are one passage: a row of constants, a bracket left over. */
const SHORT = 5;

const NAME = "[A-Za-z_$][\\w$]*";
const JS_WORDS = new RegExp(
  `^(?:(?:export|default|declare|abstract|async)[ \\t]+)*(?:(function)(?:[ \\t]*\\*[ \\t]*|[ \\t]+)|(class|interface|type|enum|namespace|const|let|var)[ \\t]+)(${NAME})[ \\t]*(.*)`,
);
/** What has to follow the name, so that "type your message" in a page's text is not a type. */
const JS_AFTER: Record<string, RegExp> = {
  function: /^[<(]/,
  class: /^(?:[<{]|extends\b|implements\b|$)/,
  interface: /^(?:[<{]|extends\b|$)/,
  type: /^(?:[<=]|$)/,
  enum: /^(?:\{|$)/,
  namespace: /^[.{]/,
};
const JS_VALUE = /^(?:[=:;,!]|$)/;
const JS_UNNAMED = /^export[ \t]+default[ \t]+(?:async[ \t]+)?(function|class)\b/;
/** `= (a) => b`, `= (` with the rest below, `= a => b`, `= function`, `= useCallback(`. */
const JS_FUNCTION_VALUE = new RegExp(
  `=[ \\t]*(?:async\\b[ \\t]*)?(?:(?:<[^()]*>)?\\(.*=>|(?:<[^()]*>)?\\($|${NAME}[ \\t]*=>|function\\b|(?:React\\.)?useCallback\\()`,
);
const JS_METHOD = new RegExp(
  `^(?:(?:public|private|protected|static|async|override|get|set)[ \\t]+)*\\*?(#?${NAME})(?:<[^()]*>)?\\(`,
);
const NOT_METHODS = new Set(
  "if for while switch catch with return function await super do else".split(" "),
);

const PYTHON = /^(?:async[ \t]+)?(def|class)[ \t]+(\w+)/;
/** Languages that name a declaration with a word: Go, Rust, Ruby, PHP, Kotlin, Swift and others. */
const WORDS =
  /^(?:(?:pub(?:\([a-z]+\))?|public|private|protected|internal|static|final|abstract|open|override|sealed|partial|data|inline|suspend|async|unsafe|export)[ \t]+)*(func|fn|fun|defp?|function|class|struct|interface|trait|enum|module|defmodule|record|protocol|object|extension|impl|type)[ \t]+(?:\([^)]*\)[ \t]*)?(?:self\.)?([A-Za-z_]\w*)/;
const WORDS_EXT = /\.(go|rs|rb|php|kts?|swift|java|cs|scala|dart|exs?|c|cc|cpp|h|hpp)$/i;
/** Pages with script inside them. */
const PAGE_EXT = /\.(vue|svelte|astro|html?)$/i;
const HEADING = /^#{1,3}[ \t]+(.*)/;

const CLASSES = new Set("class namespace module defmodule object extension impl".split(" "));
const TYPES = new Set("interface type enum struct trait protocol record".split(" "));
const CONSTANTS = new Set(["const", "let", "var"]);
function kindOf(word: string): SymbolKind {
  if (CLASSES.has(word)) return "class";
  if (TYPES.has(word)) return "type";
  return CONSTANTS.has(word) ? "constant" : "function";
}

type Lines = {
  text: string[];
  /** How far each line is indented, or -1 for an empty one. */
  indent: Int32Array;
};

function linesOf(source: string): Lines {
  const text = source.split("\n");
  const indent = new Int32Array(text.length);
  text.forEach((line, i) => {
    let at = 0;
    while (line[at] === " " || line[at] === "\t") at++;
    indent[i] = at === line.length || line[at] === "\r" ? -1 : at;
  });
  return { text, indent };
}

/** The last line of what starts on line `start`, both from 0: its closing bracket, or the last one indented further. */
function endOf({ text, indent }: Lines, start: number): number {
  const own = indent[start]!;
  let last = start;
  for (let i = start + 1; i < text.length; i++) {
    const at = indent[i]!;
    if (at < 0) continue;
    if (at <= own) {
      if (at < own || !")}]{".includes(text[i]![at]!)) return last;
      // `}: Props) {` closes the arguments and opens the body.
      if (!/(?:[{([:]|=>)\s*$/.test(text[i]!)) return i;
    }
    last = i;
  }
  return last;
}

type Named = { name: string; kind: SymbolKind };

function readScript(lines: Lines, i: number): Named | null {
  const indent = lines.indent[i]!;
  const text = lines.text[i]!.slice(indent, indent + LINE_READ).trimEnd();
  const [, fn, word = fn, name, after = ""] = JS_WORDS.exec(text) ?? [];
  if (word && name) {
    const value = kindOf(word) === "constant";
    if (!(value ? JS_VALUE : JS_AFTER[word]!).test(after)) return null;
    if (!value) return { name, kind: kindOf(word) };
    if (JS_FUNCTION_VALUE.test(after)) return { name, kind: "function" };
    return indent === 0 ? { name, kind: "constant" } : null;
  }
  const unnamed = JS_UNNAMED.exec(text)?.[1];
  if (unnamed) return { name: "default", kind: kindOf(unnamed) };
  const method = indent > 0 ? JS_METHOD.exec(text)?.[1] : undefined;
  if (!method || NOT_METHODS.has(method) || /=>|\bfunction\b/.test(text)) return null;
  const found: Named = { name: method, kind: "method" };
  if (/\)[ \t]*(?::[^{;]*)?\{/.test(text)) return found;
  if (!/[(,]$/.test(text)) return null;
  // Its arguments are on the next lines: a body has to follow them, or it is only a call.
  for (let k = i + 1; k < Math.min(lines.text.length, i + LONGEST); k++) {
    if (lines.indent[k]! < 0 || lines.indent[k]! > indent) continue;
    return /^[ \t]*\)(?!.*=>).*\{\s*$/.test(lines.text[k]!) ? found : null;
  }
  return null;
}

function headingsIn(lines: Lines): Declaration[] {
  const out: Declaration[] = [];
  let fence = "";
  lines.text.forEach((line, i) => {
    const mark = /^ {0,3}(```+|~~~+)/.exec(line)?.[1];
    if (mark) fence = !fence ? mark : mark.startsWith(fence) ? "" : fence;
    const name = mark || fence ? undefined : HEADING.exec(line)?.[1]!.trim();
    if (!name) return;
    if (out.length) out[out.length - 1]!.endLine = i;
    out.push({ name, kind: "heading", line: i + 1, endLine: lines.text.length, depth: 0 });
  });
  return out;
}

function read(path: string, lines: Lines): Declaration[] {
  const lang = languageFromPath(path);
  if (lang === "markdown") return headingsIn(lines);
  const script = lang === "typescript" || lang === "javascript" || PAGE_EXT.test(path);
  const words = lang === "python" ? PYTHON : WORDS_EXT.test(path) ? WORDS : null;
  if (!script && !words) return [];
  const out: Declaration[] = [];
  /** Those the current line is still inside of, the outermost first. */
  const open: Declaration[] = [];
  for (let i = 0; i < lines.text.length; i++) {
    const indent = lines.indent[i]!;
    if (indent < 0) continue;
    while (open.length && open[open.length - 1]!.endLine <= i) open.pop();
    let found: Named | null;
    if (script) found = readScript(lines, i);
    else {
      const match = words!.exec(lines.text[i]!.slice(indent, indent + LINE_READ));
      const inside = open[open.length - 1]?.kind;
      const kind = match && kindOf(match[1]!);
      found = match && {
        name: match[2]!,
        kind: kind === "function" && inside === "class" ? "method" : kind!,
      };
    }
    if (!found) continue;
    const next = { ...found, line: i + 1, endLine: endOf(lines, i) + 1, depth: open.length };
    out.push(next);
    open.push(next);
  }
  return out;
}

/** The functions, classes, types, top-level constants and headings of a file, in order. */
export function declarationsIn(path: string, source: string): Declaration[] {
  return read(path, linesOf(source));
}

/** A comment or a decorator. */
const ABOVE = /^\s*(?:\/[/*]|\*|@|#[ ![]|--)/;

/**
 * The whole file, cut at its declarations: each line is in one passage, with the comment above
 * a declaration in the declaration's own.
 */
export function passagesIn(path: string, source: string): Passage[] {
  const lines = linesOf(source);
  const total = lines.text.length;
  const found = read(path, lines);
  /** The innermost declaration each line is in. An inner one comes later, so it overwrites. */
  const owner = new Int32Array(total).fill(-1);
  let before = 0;
  found.forEach((it, k) => {
    let from = it.line - 1;
    // Not past the declaration before it: `*walk() {}` begins like a line of a comment.
    if (it.kind !== "heading") while (from > before && ABOVE.test(lines.text[from - 1]!)) from--;
    owner.fill(k, from, it.endLine);
    before = it.line;
  });
  const out: Passage[] = [];
  for (let from = 0, to = 1; from < total; from = to++) {
    while (to < total && owner[to] === owner[from]) to++;
    const it = found[owner[from]!];
    const begins = it !== undefined && it.line > from && it.line <= to;
    const last = out[out.length - 1];
    // What is left of a function after one inside it, or a line or two between declarations.
    if (last && !begins && to - from < SHORT) {
      last.endLine = to;
      continue;
    }
    if (
      last?.name &&
      it &&
      to - from < SHORT &&
      last.endLine - last.startLine + 1 < SHORT &&
      it.kind !== "heading"
    ) {
      last.name += `, ${it.name}`;
      last.endLine = to;
      continue;
    }
    // A few lines more, rather than a last piece of a few lines.
    for (let at = from, end: number; at < to; at = end) {
      end = to - at < LONGEST + SHORT ? to : at + LONGEST;
      out.push({ name: it?.name ?? "", startLine: at + 1, endLine: end });
    }
  }
  return out;
}
