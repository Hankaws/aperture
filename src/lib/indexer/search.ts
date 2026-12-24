import { declarationsIn, passagesIn, type Passage } from "../parser/chunk.ts";
import { tokenize } from "./embed.ts";
import type { ProjectSymbol } from "@/lib/workspace/types";

/** How often each word is in a text, and how many words the text has. */
export type Words = { counts: Map<string, number>; length: number };

/** A function, a section or the code between them, counted with its name and the file's path. */
type Part = Passage & Words & { nameWords: string[] };

/** A file ready to be searched. */
type FileEntry = Words & {
  path: string;
  content: string;
  parts: Part[];
  /** The words of the file's name, and of the folders it is in. */
  nameWords: string[];
  folderWords: string[];
  about: "code" | "docs" | "tests";
};

/**
 * What was read from a file, reused while the file is unchanged: an edit reads one file again,
 * not the project.
 *
 * Safe to share across callers on a server: an entry is served only when the
 * caller passes content identical to what produced it, so it can never return
 * anything the caller did not already hold. Bounded by content size, because a
 * warm instance would otherwise retain every project it ever searched.
 */
type Cached = { content: string; entry?: FileEntry; symbols?: ProjectSymbol[] };
const fileCache = new Map<string, Cached>();
let cachedBytes = 0;
export const INDEX_CACHE_BYTES = 8_000_000;

function evict(path: string) {
  const old = fileCache.get(path);
  if (!old) return;
  cachedBytes -= old.content.length;
  fileCache.delete(path);
}

function cached(path: string, content: string): Cached {
  const hit = fileCache.get(path);
  const file = hit?.content === content ? hit : { content };
  // Always put back last, so Map order tracks recency and the eviction below is LRU.
  evict(path);
  if (content.length <= INDEX_CACHE_BYTES) {
    fileCache.set(path, file);
    cachedBytes += content.length;
    for (const oldest of fileCache.keys()) {
      if (cachedBytes <= INDEX_CACHE_BYTES) break;
      evict(oldest);
    }
  }
  return file;
}

/** For tests: start from a cold cache. */
export function clearIndexCache() {
  fileCache.clear();
  cachedBytes = 0;
}

export function indexCacheStats() {
  return { files: fileCache.size, bytes: cachedBytes };
}

/** Every name the project declares, for the editor's autocomplete. Nearly free once files are cached. */
export function symbolIndex(files: Record<string, string>): ProjectSymbol[] {
  return Object.entries(files).flatMap(([path, content]) => {
    const file = cached(path, content);
    file.symbols ??= declarationsIn(path, content).map(({ name, kind }) => ({ path, name, kind }));
    return file.symbols;
  });
}

/** Written by a tool, not by a person: never what a question is about. */
export const GENERATED =
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|(yarn|bun|cargo|poetry|composer|gemfile|uv)\.lock|go\.sum)$|\.min\.(js|css)$/i;
const DOCS = /\.(md|mdx|txt|rst)$/i;
const TESTS = /\.(test|spec)\.\w+$|(^|\/)(__tests__|tests?|e2e)\//i;
/** Endings that say what a file is for, not what it is about: `store.server.ts` is about a store. */
const NAME_ENDING = /(\.(server|client|api|worker|test|spec|d))?\.\w+$/;

const distinct = (text: string) => [...new Set(tokenize(text))];

function countWords(words: string[], counts = new Map<string, number>()) {
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
  return counts;
}

export function wordsOf(text: string): Words {
  const words = tokenize(text);
  return { counts: countWords(words), length: words.length };
}

export function averageLength(texts: Words[]): number {
  return texts.reduce((sum, { length }) => sum + length, 0) / Math.max(1, texts.length);
}

/** How much a word says: more, the fewer of the texts have it; 0 when none has. */
export function rarity(texts: Words[]): (word: string) => number {
  const holders = new Map<string, number>();
  for (const { counts } of texts)
    for (const word of counts.keys()) holders.set(word, (holders.get(word) ?? 0) + 1);
  return (word) => {
    const n = holders.get(word);
    return n ? Math.log((texts.length + 1) / (n + 0.5)) : 0;
  };
}

function readFile(path: string, content: string): FileEntry {
  const lines = content.split("\n");
  const pathWords = tokenize(path);
  const counts = countWords(pathWords);
  let length = pathWords.length;
  const parts = passagesIn(path, content).map((passage): Part => {
    const words = tokenize(lines.slice(passage.startLine - 1, passage.endLine).join("\n"));
    countWords(words, counts);
    length += words.length;
    const all = [...pathWords, ...tokenize(passage.name), ...words];
    return {
      ...passage,
      counts: countWords(all),
      length: all.length,
      nameWords: distinct(passage.name),
    };
  });
  const slash = path.lastIndexOf("/") + 1;
  return {
    path,
    content,
    counts,
    length,
    parts,
    nameWords: distinct(path.slice(slash).replace(NAME_ENDING, "")),
    folderWords: distinct(path.slice(0, slash)),
    about: DOCS.test(path) ? "docs" : TESTS.test(path) ? "tests" : "code",
  };
}

export type CodeIndex = {
  files: FileEntry[];
  /** How much a word says, by how many parts have it. */
  weight: (word: string) => number;
  /** The average number of words in a file, and in a part of one. */
  fileLength: number;
  partLength: number;
};

/** The project, ready to be searched. Built again after an edit: only the changed file is read again. */
export function indexFiles(files: Record<string, string>): CodeIndex {
  const entries = Object.entries(files)
    .filter(([path]) => !GENERATED.test(path))
    .map(([path, content]) => (cached(path, content).entry ??= readFile(path, content)));
  const parts = entries.flatMap((entry) => entry.parts);
  return {
    files: entries,
    weight: rarity(parts),
    fileLength: averageLength(entries),
    partLength: averageLength(parts),
  };
}

/** The words of a question that say something, each with how much. */
export type Asked = Map<string, number>;

/** A pasted log can bring thousands of words. The rarest say the most. */
const MAX_WORDS = 100;

export function askedWords(question: string, weight: (word: string) => number): Asked {
  const words = distinct(question)
    .map((word): [string, number] => [word, weight(word)])
    .filter(([, says]) => says > 0)
    .sort((a, b) => b[1] - a[1]);
  return new Map(words.slice(0, MAX_WORDS));
}

const K1 = 1.2;

/**
 * Okapi BM25: a rare word counts for more than a common one, a second mention for less than
 * the first, and a long text has to say a word more often. `b` is how much length counts.
 */
export function bm25(asked: Asked, { counts, length }: Words, average: number, b: number): number {
  let score = 0;
  for (const [word, weight] of asked) {
    const n = counts.get(word);
    if (n) score += (weight * n * (K1 + 1)) / (n + K1 * (1 - b + (b * length) / average));
  }
  return score;
}

/**
 * What makes a file the answer, in shares of the best score in the project. Tuned on the
 * development questions and on past changes of this project (`scripts/retrieval-bench.ts`),
 * where a tenth more or less of any of them moved a question or two of 154.
 */
const FILE = 0.6;
const PART = 0.4;
const FILE_NAME = 0.25;
const FOLDERS = 0.1;
const PART_NAME = 0.2;
/** The question has the exact name of a function or class, such as `saveDraft`. */
const EXACT_NAME = 0.5;
/** Notes and tests say the same words as the code they are about, which is what is looked for. */
const NOT_CODE = 0.7;

/** Names from code in a question: with a capital inside, an underscore or a digit, or the whole of it. */
function codeNames(question: string): Set<string> {
  const names = question.match(/[A-Za-z_$][\w$]*/g) ?? [];
  return new Set(names.filter((name) => names.length === 1 || /[a-z][A-Z]|_|\d/.test(name)));
}

type Ranked = { file: FileEntry; part: Part; score: number };

/** The files that share a word with the question, best first, each with its best part. */
function rank(index: CodeIndex, question: string, asked: Asked): Ranked[] {
  const wantsTests = asked.has("test") || asked.has("spec");
  const names = codeNames(question);
  let all = 0;
  for (const weight of asked.values()) all += weight;
  /** How well a name and the question cover each other, from 0 to 1. */
  const covers = (name: string[]) => {
    let shared = 0;
    let own = 0;
    for (const word of name) {
      shared += asked.get(word) ?? 0;
      own += index.weight(word);
    }
    return shared ? shared / Math.sqrt(own * all) : 0;
  };
  let bestFile = 0;
  let bestPart = 0;
  const scored = index.files
    .map((file) => ({ file, score: bm25(asked, file, index.fileLength, 0.5) }))
    .filter(({ score }) => score > 0)
    .map(({ file, score }) => {
      const parts = file.parts.map((part) => bm25(asked, part, index.partLength, 0.75));
      bestFile = Math.max(bestFile, score);
      for (const part of parts) bestPart = Math.max(bestPart, part);
      return { file, score, parts };
    });
  return scored
    .map(({ file, score, parts }): Ranked => {
      let part = file.parts[0]!;
      let best = -1;
      file.parts.forEach((it, i) => {
        const exact = names.size > 0 && it.name.split(", ").some((name) => names.has(name));
        const value =
          (PART * parts[i]!) / bestPart +
          PART_NAME * covers(it.nameWords) +
          (exact ? EXACT_NAME : 0);
        if (value > best) [part, best] = [it, value];
      });
      const total =
        (FILE * score) / bestFile +
        best +
        FILE_NAME * covers(file.nameWords) +
        FOLDERS * covers(file.folderWords);
      const quiet = file.about === "docs" || (file.about === "tests" && !wantsTests);
      return { file, part, score: quiet ? total * NOT_CODE : total };
    })
    .sort((a, b) => b.score - a.score);
}

export type SearchHit = {
  path: string;
  /** The function, class or heading, or empty for code outside of one; and its lines. */
  name: string;
  startLine: number;
  endLine: number;
  /** Its lines that say the most about the question. */
  excerpt: { startLine: number; endLine: number; text: string };
  score: number;
};

/** Lines of code shown for each hit. */
const EXCERPT_LINES = 28;
/** A longer line is generated code or data; it is cut, as in `grepSearch`. */
const EXCERPT_LINE = 240;

/** The `size` lines of a part with the most of the question in them, in the middle when there are more. */
function excerpt({ file, part }: Ranked, asked: Asked, size: number): SearchHit["excerpt"] {
  const lines = file.content.split("\n").slice(part.startLine - 1, part.endLine);
  let from = 0;
  if (lines.length > size) {
    const found = lines.map((line) => distinct(line).filter((word) => asked.has(word)));
    let best = -1;
    for (let at = 0; at + size <= lines.length; at++) {
      let score = 0;
      for (const word of new Set(found.slice(at, at + size).flat())) score += asked.get(word)!;
      if (score > best) [from, best] = [at, score];
    }
    const matched = found.slice(from, from + size).flatMap((words, i) => (words.length ? [i] : []));
    const middle = from + ((matched[0] ?? 0) + (matched[matched.length - 1] ?? 0) + 1 - size) / 2;
    from = Math.min(Math.max(0, Math.floor(middle)), lines.length - size);
  }
  const text = lines.slice(from, from + size).map((line) => line.slice(0, EXCERPT_LINE));
  const startLine = part.startLine + from;
  return { startLine, endLine: startLine + text.length - 1, text: text.join("\n") };
}

/**
 * The files that answer a question, best first, each with the place in it that fits best.
 * One place per file: a second one from the same file would push another file out.
 */
export function semanticSearch(
  index: CodeIndex,
  question: string,
  limit = 8,
  lines = EXCERPT_LINES,
): SearchHit[] {
  const asked = askedWords(question, index.weight);
  return rank(index, question, asked)
    .slice(0, limit)
    .map((hit) => ({
      path: hit.file.path,
      name: hit.part.name,
      startLine: hit.part.startLine,
      endLine: hit.part.endLine,
      excerpt: excerpt(hit, asked, lines),
      score: hit.score,
    }));
}

/** Hits as the agent reads them: the path, the name and the lines, then the code. */
export function showHits(hits: SearchHit[]): string {
  return hits
    .map(({ path, name, excerpt: { startLine, endLine, text } }) => {
      const place = [`# ${path}`, name, `L${startLine}-L${endLine}`].filter(Boolean).join("  ");
      return `${place}\n${text}`;
    })
    .join("\n\n---\n\n");
}

/** The paths of the files that share a word with the question, best first. */
export function filesAbout(index: CodeIndex, question: string): string[] {
  return rank(index, question, askedWords(question, index.weight)).map(({ file }) => file.path);
}

/** A regex runs on at most this much of each line, so a long line cannot make one slow. */
export const GREP_REGEX_LINE = 500;
/** Unbounded repeats (`*`, `+`, `{n,}`, `{n,m}` past 10) allowed in one pattern; each one can multiply the work. */
const MAX_UNBOUNDED = 2;
/** Repeats of any kind allowed in one pattern: `a?a?a?…` doubles the work with each. */
const MAX_REPEATS = 6;
/** A search stops once it has run this long, between lines, and says so. */
export const GREP_BUDGET_MS = 1000;

/** The repeat (`*`, `+`, `?`, `{n}`, `{n,}`, `{n,m}`) at `i`, with its length and whether it is unbounded. */
function repeatAt(raw: string, i: number): { length: number; unbounded: boolean } | null {
  const c = raw[i];
  if (c === "*" || c === "+") return { length: 1, unbounded: true };
  if (c === "?") return { length: 1, unbounded: false };
  if (c !== "{") return null;
  const m = /^\{(\d+)(,(\d*))?\}/.exec(raw.slice(i));
  if (!m) return null;
  const max = m[2] === undefined ? Number(m[1]) : m[3] === "" ? Infinity : Number(m[3]);
  return { length: m[0].length, unbounded: max > 10 };
}

/**
 * Why `raw` is not run as a regular expression, or null when it can be. The agent writes the
 * pattern, and text in the project it reads can steer that, so a pattern that makes the regex
 * engine backtrack for minutes, such as `(a+)+$` or `a*a*a*b`, must never run: repeats inside a
 * repeated group, back-references, lookarounds, and more repeats than a search needs.
 */
export function unsafeGrepPattern(raw: string): string | null {
  if (raw.length === 0) return "it is empty";
  type Group = { repeats: boolean; alternates: boolean };
  const stack: Group[] = [{ repeats: false, alternates: false }];
  let closed: Group | null = null;
  let unbounded = 0;
  let repeats = 0;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === "\\") {
      if (/[1-9k]/.test(raw[i + 1] ?? "")) return "it has a back-reference";
      i++;
      closed = null;
      continue;
    }
    if (c === "[") {
      let j = i + 1;
      if (raw[j] === "^") j++;
      if (raw[j] === "]") j++;
      while (j < raw.length && raw[j] !== "]") j += raw[j] === "\\" ? 2 : 1;
      i = j;
      closed = null;
      continue;
    }
    if (c === "(") {
      if (raw[i + 1] === "?") return "it has a lookaround or a special group";
      stack.push({ repeats: false, alternates: false });
      closed = null;
      continue;
    }
    if (c === ")") {
      if (stack.length < 2) return "its brackets do not match";
      const group = stack.pop()!;
      const outer = stack[stack.length - 1]!;
      outer.repeats ||= group.repeats;
      outer.alternates ||= group.alternates;
      closed = group;
      continue;
    }
    if (c === "|") {
      stack[stack.length - 1]!.alternates = true;
      closed = null;
      continue;
    }
    const repeat = repeatAt(raw, i);
    if (repeat) {
      if (closed && (closed.repeats || closed.alternates))
        return "it repeats a group that repeats or has choices";
      repeats++;
      if (repeat.unbounded) unbounded++;
      stack[stack.length - 1]!.repeats = true;
      i += repeat.length - 1;
      if (raw[i + 1] === "?") i++; // lazy: the same repeat
      closed = null;
      continue;
    }
    closed = null;
  }
  if (unbounded > MAX_UNBOUNDED) return `it has more than ${MAX_UNBOUNDED} open-ended repeats`;
  if (repeats > MAX_REPEATS) return `it has more than ${MAX_REPEATS} repeats`;
  return null;
}

export type GrepResult = {
  hits: Array<{ path: string; line: number; text: string }>;
  /** Why the pattern was searched as plain text instead of as a regular expression, or null. */
  plainText: string | null;
  /** True when the search ran out of time before reading every file. */
  stopped: boolean;
};

/**
 * Lines matching `pattern`: a regular expression when it is safe to run one (`unsafeGrepPattern`)
 * and it compiles, plain text otherwise, case-insensitive either way. The regex sees at most
 * GREP_REGEX_LINE characters of a line, and the whole search stops after GREP_BUDGET_MS.
 */
export function grepSearch(
  files: Record<string, string>,
  pattern: string,
  maxHits = 40,
  pathPrefix?: string,
  now: () => number = Date.now,
): GrepResult {
  const hits: GrepResult["hits"] = [];
  const raw = pattern.slice(0, 80);
  let plainText = unsafeGrepPattern(raw);
  let regex: RegExp | null = null;
  if (!plainText) {
    try {
      regex = new RegExp(raw, "i");
      // V8 interprets a pattern the first time it runs and compiles it for the second, which is many
      // times faster: this run on nothing is the slow one, so no line of the project gets it.
      regex.test("");
    } catch {
      plainText = "it is not a valid regular expression";
    }
  }
  const needle = raw.toLowerCase();
  const deadline = now() + GREP_BUDGET_MS;
  const prefix = pathPrefix?.trim() ?? "";
  for (const [path, content] of Object.entries(files)) {
    if (
      prefix &&
      path !== prefix &&
      !path.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`) &&
      !path.endsWith(`/${prefix}`)
    ) {
      continue;
    }
    const lines = content.split("\n");
    for (let i = 0; i < lines.length && hits.length < maxHits; i++) {
      if (now() > deadline) return { hits, plainText, stopped: true };
      const text = lines[i]!;
      const ok = regex
        ? regex.test(text.slice(0, GREP_REGEX_LINE))
        : text.toLowerCase().includes(needle);
      if (ok) hits.push({ path, line: i + 1, text: text.slice(0, 240) });
    }
    if (hits.length >= maxHits) break;
  }
  return { hits, plainText, stopped: false };
}

/** The matching lines alone (`grepSearch`). */
export function grepFiles(
  files: Record<string, string>,
  pattern: string,
  maxHits = 40,
  pathPrefix?: string,
): Array<{ path: string; line: number; text: string }> {
  return grepSearch(files, pattern, maxHits, pathPrefix).hits;
}
