/**
 * The JavaScript/TypeScript parser, configured per file extension.
 *
 * Syntax checking and import resolution parse the same files, and each had grown
 * its own copy of this. One cache means a dialect is configured once for the whole
 * process. Search does not use it: see `chunk.ts`.
 */
import { parser as jsParser } from "@lezer/javascript";
import { stretch, timeLeft, type Stretch } from "../security/time-limit.ts";

export type JsParser = ReturnType<typeof jsParser.configure>;
/** Lezer's own types, through the parser rather than a package not in package.json. */
export type Tree = ReturnType<JsParser["parse"]>;

const parsers = new Map<string, JsParser>();

/** `ts` for .ts/.mts/.cts, `jsx` for .jsx, both for .tsx, neither for plain .js. */
export function dialectFor(path: string): string {
  const ts = /\.(m|c)?tsx?$/i.test(path);
  const jsx = /x$/i.test(path);
  return [ts ? "ts" : "", jsx ? "jsx" : ""].filter(Boolean).join(" ");
}

export function jsParserFor(path: string): JsParser {
  const dialect = dialectFor(path);
  let cached = parsers.get(dialect);
  if (!cached) {
    cached = jsParser.configure(dialect ? { dialect } : {});
    parsers.set(dialect, cached);
  }
  return cached;
}

/** How long the parser may take over one file: the largest that is parsed takes it a tenth of this. */
export const PARSE_MS = 2_000;

/** Trees read lately, by dialect and text: the checks of one change ask for the same file several times. */
const trees = new Map<string, Tree>();
const KEPT_CHARS = 5_000_000;
let kept = 0;

/** `text` parsed; `whole` is false where the time was over before the text, and the tree ends there. */
export function parseScript(
  path: string,
  text: string,
  time: Stretch = stretch(PARSE_MS),
): { tree: Tree; whole: boolean } {
  const key = `${dialectFor(path)}\n${text}`;
  const known = trees.get(key);
  if (known) return { tree: known, whole: true };
  const parse = jsParserFor(path).startParse(text);
  for (let step = 1; ; step += 1) {
    const whole = parse.stoppedAt === null;
    const tree = parse.advance();
    if (tree) {
      if (whole) keep(key, tree);
      return { tree, whole };
    }
    if (whole && step % 16 === 0 && timeLeft(time) <= 0) parse.stopAt(parse.parsedPos);
  }
}

function keep(key: string, tree: Tree): void {
  trees.set(key, tree);
  kept += key.length;
  for (const oldest of trees.keys()) {
    if (kept <= KEPT_CHARS) break;
    trees.delete(oldest);
    kept -= oldest.length;
  }
}
