import { languageFromPath } from "./language.ts";
import type { ChunkKind, SyntaxChunk } from "@/lib/workspace/types";

const WINDOW = 80;
const OVERLAP = 16;

/**
 * A function inside another is a part of its own, and is in the text of the other one too. In code
 * as people write it all the parts of a file hold up to six times its length together. Past ten
 * times, and a little for short files, a part has only the start of its text.
 */
const TIMES = 10;
const MORE = 20_000;
const START = 200;

/** Collects the parts of one file, which are whole lines of it. */
class Parts {
  readonly out: SyntaxChunk[] = [];
  private readonly source: string;
  /** Where each line starts. */
  private readonly starts: number[] = [0];
  private room: number;

  constructor(source: string) {
    this.source = source;
    this.room = source.length * TIMES + MORE;
    for (let at = source.indexOf("\n"); at >= 0; at = source.indexOf("\n", at + 1))
      this.starts.push(at + 1);
  }

  /** Whether there is room for more text: if not, a part's end need not be looked for either. */
  get open(): boolean {
    return this.room > 0;
  }

  /** The line that the character at `index` is in, from 1. */
  lineAt(index: number): number {
    let low = 0;
    let high = this.starts.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.starts[middle]! <= index) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  add(name: string, kind: ChunkKind, startLine: number, endLine: number) {
    const after = this.starts[endLine];
    const from = this.starts[startLine - 1]!;
    const text = this.source.slice(from, after === undefined ? undefined : after - 1);
    this.out.push({
      name,
      kind,
      startLine,
      endLine,
      text: text.length <= this.room ? text : text.slice(0, START),
    });
    this.room -= text.length;
  }
}

/** Where `char` comes next. It is asked for places that only go up, so the text is read once. */
function nextOf(source: string, char: string): (from: number) => number {
  let at = source.indexOf(char);
  return (from) => {
    if (at >= 0 && at < from) at = source.indexOf(char, from);
    return at;
  };
}

/** Where `pattern` (a sticky one) ends when it matches right at `at`, or -1. */
function endOf(pattern: RegExp, source: string, at: number): number {
  pattern.lastIndex = at;
  return pattern.test(source) ? pattern.lastIndex : -1;
}

function matchBrace(source: string, openIndex: number): number {
  let depth = 0;
  let inStr: string | null = null;
  let escaped = false;
  for (let i = openIndex; i < source.length; i++) {
    const ch = source[i]!;
    if (inStr) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      inStr = ch;
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") {
      i = source.indexOf("\n", i);
      if (i < 0) return source.length;
      continue;
    }
    if (ch === "{" || ch === "(") depth += 1;
    else if (ch === "}" || ch === ")") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return source.length;
}

/** A name found in the text, and where the words that declare it start and end. */
type Found = { name: string; start: number; end: number };

/*
 * The readers below take a text once from its start to its end, however it is written: where one
 * pattern would try the same white space, word or bracket again from each place before it, there
 * are two, and what the second one found is kept.
 */

function* classesIn(source: string): Generator<Found> {
  const words = /(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+(\w+)/g;
  for (const match of source.matchAll(words))
    yield { name: match[1]!, start: match.index, end: match.index + match[0].length };
}

function* functionsIn(source: string): Generator<Found> {
  const words = /(?:export\s+)?(?:async\s+)?function\s*(?:\*\s*)?(\w+)/g;
  for (let match = words.exec(source); match; match = words.exec(source)) {
    const name = match[1]!;
    const end = endOf(/\s*\(/y, source, words.lastIndex);
    if (end >= 0) yield { name, start: match.index, end };
    // The word is not a name, but the next `function` may be the last letters of it.
    words.lastIndex = end >= 0 ? end : words.lastIndex - Math.min(name.length, "function".length);
  }
}

function* arrowsIn(source: string): Generator<Found> {
  const words = /(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=\s*/g;
  const nextClose = nextOf(source, ")");
  let close = -1;
  let arrow = -1;
  for (let match = words.exec(source); match; match = words.exec(source)) {
    const at = words.lastIndex;
    const open = endOf(/(?:async\s*)?\(/y, source, at);
    let end: number;
    if (open >= 0) {
      const next = nextClose(open);
      if (next !== close) arrow = next < 0 ? -1 : endOf(/\s*=>/y, source, next + 1);
      close = next;
      end = arrow;
    } else end = endOf(/(?:async\s*)?[A-Za-z_]\w*\s*=>/y, source, at);
    if (end < 0) continue;
    yield { name: match[1]!, start: match.index, end };
    words.lastIndex = end;
  }
}

const NOT_METHODS = new Set(["if", "for", "while", "switch", "catch"]);

function* methodsIn(source: string): Generator<Found> {
  // The white space in front of it, from the first line that starts inside.
  const space = /(?:^|[\n\r\u2028\u2029])\s+/g;
  const words = /(?:async\s+(?!\s))?(?:static\s+(?!\s))?(?:get|set|)\s*([A-Za-z_]\w*)\s*\(/y;
  for (let match = space.exec(source); match; match = space.exec(source)) {
    words.lastIndex = space.lastIndex;
    const name = words.exec(source)?.[1];
    if (name === undefined) continue;
    space.lastIndex = words.lastIndex;
    const start = match.index === 0 ? 0 : match.index + 1;
    if (!NOT_METHODS.has(name)) yield { name, start, end: words.lastIndex };
  }
}

function chunkJsFamily(source: string): SyntaxChunk[] {
  const parts = new Parts(source);
  const kinds: Array<[kind: ChunkKind, found: Iterable<Found>]> = [
    ["class", classesIn(source)],
    ["function", functionsIn(source)],
    ["function", arrowsIn(source)],
    ["method", methodsIn(source)],
  ];
  for (const [kind, found] of kinds) {
    const nextBrace = nextOf(source, "{");
    for (const { name, start, end } of found) {
      const brace = nextBrace(start);
      if (brace < 0 && kind === "method") break;
      const last = brace >= 0 && parts.open ? matchBrace(source, brace) : end;
      parts.add(name, kind, parts.lineAt(start), parts.lineAt(Math.max(start, last - 1)));
    }
  }
  return dedupeChunks(parts.out, source);
}

function chunkPython(source: string): SyntaxChunk[] {
  const parts = new Parts(source);
  const lines = source.split("\n");
  const starts: Array<{ line: number; indent: number; name: string; kind: ChunkKind }> = [];

  lines.forEach((line, i) => {
    const trimmed = line.trimEnd();
    const match = /^( *)(def|async def|class)\s+(\w+)/.exec(trimmed);
    if (!match) return;
    const indent = match[1]?.length ?? 0;
    const kind: ChunkKind = match[2] === "class" ? "class" : "function";
    starts.push({ line: i, indent, name: match[3] ?? "block", kind });
  });

  starts.forEach((item, idx) => {
    let end = lines.length;
    for (let j = idx + 1; j < starts.length; j++) {
      if (starts[j]!.indent <= item.indent) {
        end = starts[j]!.line;
        break;
      }
    }
    if (idx === starts.length - 1) {
      for (let k = item.line + 1; k < lines.length; k++) {
        const t = lines[k]!;
        if (t.trim() === "") continue;
        const indent = t.match(/^ */)?.[0].length ?? 0;
        if (indent <= item.indent && t.trim() !== "") {
          end = k;
          break;
        }
      }
    }
    parts.add(item.name, item.kind, item.line + 1, end);
  });

  return parts.out;
}

function chunkMarkdown(source: string): SyntaxChunk[] {
  const lines = source.split("\n");
  const headings: Array<{ line: number; name: string }> = [];
  lines.forEach((line, i) => {
    const m = /^(#{1,3})\s+(.+)$/.exec(line);
    if (m) headings.push({ line: i, name: m[2]!.trim() });
  });
  return headings.map((h, i) => {
    const end = i + 1 < headings.length ? headings[i + 1]!.line : lines.length;
    return {
      name: h.name,
      kind: "heading" as const,
      startLine: h.line + 1,
      endLine: end,
      text: lines.slice(h.line, end).join("\n"),
    };
  });
}

function chunkWindows(source: string): SyntaxChunk[] {
  const lines = source.split("\n");
  if (lines.length === 0) return [];
  const chunks: SyntaxChunk[] = [];
  for (let i = 0; i < lines.length; i += WINDOW - OVERLAP) {
    const startLine = i + 1;
    const endLine = Math.min(lines.length, i + WINDOW);
    chunks.push({
      name: `L${startLine}-L${endLine}`,
      kind: "block",
      startLine,
      endLine,
      text: lines.slice(i, endLine).join("\n"),
    });
    if (endLine >= lines.length) break;
  }
  return chunks;
}

function dedupeChunks(chunks: SyntaxChunk[], source: string): SyntaxChunk[] {
  const sorted = [...chunks].sort((a, b) => a.startLine - b.startLine || b.endLine - a.endLine);
  const out: SyntaxChunk[] = [];
  /** The line of the last part with each name. */
  const lines = new Map<string, number>();
  for (const chunk of sorted) {
    if (chunk.startLine - (lines.get(chunk.name) ?? -1) <= 1) continue;
    lines.set(chunk.name, chunk.startLine);
    out.push(chunk);
  }
  if (out.length === 0) return chunkWindows(source);
  return out;
}

export function chunkSource(path: string, source: string): SyntaxChunk[] {
  const lang = languageFromPath(path);
  let chunks: SyntaxChunk[] = [];
  if (lang === "typescript" || lang === "javascript") chunks = chunkJsFamily(source);
  else if (lang === "python") chunks = chunkPython(source);
  else if (lang === "markdown") chunks = chunkMarkdown(source);
  else chunks = chunkWindows(source);

  if (chunks.length === 0) chunks = chunkWindows(source);

  const module: SyntaxChunk = {
    name: path.split("/").pop() ?? path,
    kind: "module",
    startLine: 1,
    endLine: Math.max(1, source.split("\n").length),
    text: source.length > 4000 ? source.slice(0, 4000) : source,
  };
  return [module, ...chunks.filter((c) => c.kind !== "module")];
}
