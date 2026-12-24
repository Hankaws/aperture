/**
 * Parse errors as TypeScript's own parser finds them, for wherever the
 * compiler is already loaded: the server, Agent Check, the bot, the tsc
 * worker. Lezer (syntax-check.ts) stays the fast first look everywhere; it
 * lags behind the language in places (arrow functions with a type predicate,
 * generic call signatures, …), so when it finds an error and TypeScript is at
 * hand, TypeScript has the last word.
 */
import type ts from "typescript";
import { stopCount, stretch, within, type Stretch } from "../security/time-limit.ts";

type Ts = typeof ts;

/** A second opinion on a file the fast parser found errors in: its parse errors, or null for no opinion. */
export type ParseCheck = (path: string, text: string) => string[] | null;

const MAX_ISSUES = 4;

function scriptKind(t: Ts, path: string): ts.ScriptKind {
  if (/\.tsx$/i.test(path)) return t.ScriptKind.TSX;
  if (/\.(m|c)?ts$/i.test(path)) return t.ScriptKind.TS;
  if (/\.jsx$/i.test(path)) return t.ScriptKind.JSX;
  // Plain .js may hold JSX in a React project; TypeScript reads it as JSX only when told so.
  return /\.(m|c)?js$/i.test(path) ? t.ScriptKind.JSX : t.ScriptKind.Unknown;
}

/** Parse errors in Lezer's words, with TypeScript's message: one per line, at most a few. */
export function parseErrorLines(found: Array<{ line: number; message: string }>): string[] {
  const byLine = new Map<number, string>();
  for (const { line, message } of found) {
    if (!byLine.has(line))
      byLine.set(line, `parse error at line ${line}: ${message.slice(0, 160)}`);
  }
  const lines = [...byLine.keys()].sort((a, b) => a - b);
  const shown = lines.slice(0, MAX_ISSUES).map((line) => byLine.get(line)!);
  if (lines.length > MAX_ISSUES) shown.push(`+${lines.length - MAX_ISSUES} more parse errors`);
  return shown;
}

/** The syntax errors TypeScript's parser reports for `text`. */
export function tsParseIssues(t: Ts, path: string, text: string): string[] {
  const file = t.createSourceFile(path, text, t.ScriptTarget.Latest, false, scriptKind(t, path));
  // The parser's own diagnostics: what `program.getSyntacticDiagnostics` returns, without a program.
  const found = (file as unknown as { parseDiagnostics?: readonly ts.DiagnosticWithLocation[] })
    .parseDiagnostics;
  return parseErrorLines(
    (found ?? []).map((diagnostic) => ({
      line: file.getLineAndCharacterOfPosition(diagnostic.start).line + 1,
      message: t.flattenDiagnosticMessageText(diagnostic.messageText, " "),
    })),
  );
}

/** How often work had been stopped (`stopCount`) when each compiler was last seen to be in order. */
const inOrder = new WeakMap<Ts, number>();
/** Compilers that did not get over it: nothing they say can be trusted. */
const spoilt = new WeakSet<Ts>();

/**
 * Whether what `t` says can be trusted. TypeScript keeps what it knows of the file it is in until
 * that file's end, so after it was stopped halfway the next one could be read as part of the last.
 * A small file, read and bound to its end, clears that.
 */
export function isSound(t: Ts): boolean {
  if (inOrder.get(t) !== stopCount()) {
    const name = "/a.ts";
    // One thing is not cleared: that TypeScript was in a comment's type, where the `*` that a line
    // starts with counts for nothing. Then this has a mistake.
    const file = t.createSourceFile(name, "const a = (1\n* 2);\n", t.ScriptTarget.Latest);
    const program = t.createProgram({
      rootNames: [name],
      options: { noLib: true, types: [] },
      host: {
        getSourceFile: (path) => (path === name ? file : undefined),
        getDefaultLibFileName: () => "lib.d.ts",
        writeFile: () => {},
        getCurrentDirectory: () => "/",
        getCanonicalFileName: (path) => path,
        useCaseSensitiveFileNames: () => true,
        getNewLine: () => "\n",
        fileExists: (path) => path === name,
        readFile: () => undefined,
      },
    });
    program.getSemanticDiagnostics(file);
    if (program.getSyntacticDiagnostics(file).length > 0) spoilt.add(t);
    inOrder.set(t, stopCount());
  }
  return !spoilt.has(t);
}

/**
 * What `run` gets out of TypeScript about files somebody else wrote, or null when that took longer
 * than there was time, or `t` can no longer be trusted.
 */
export function askTs<T>(t: Ts, time: Stretch, run: () => T): { value: T } | null {
  if (!isSound(t)) return null;
  try {
    return within(time, run);
  } catch (error) {
    // It gave up halfway, as with a file nested too deep.
    inOrder.delete(t);
    throw error;
  } finally {
    isSound(t);
  }
}

/** How long TypeScript may read one file: the largest that Lezer reads takes it a tenth of this. */
const PARSE_MS = 2_000;
/** Once it was stopped, it is not asked for this long: it is only the second opinion. */
const REST_MS = 20_000;
let rests = 0;

/** TypeScript's parser as a `ParseCheck`, for scripts it reads. */
export function tsParseCheck(t: Ts): ParseCheck {
  return (path, text) => {
    if (performance.now() < rests) return null;
    const found = askTs(t, stretch(PARSE_MS), () => tsParseIssues(t, path, text));
    if (!found) rests = performance.now() + REST_MS;
    return found?.value ?? null;
  };
}
