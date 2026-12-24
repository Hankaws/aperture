import { declarationsIn, type Declaration } from "../parser/chunk.ts";
import { GENERATED } from "./search.ts";

const SKIP = /(^|\/)(node_modules|dist|build|\.git)\//i;
const MAX_CHARS = 5000;
/** Names shown of one file, and when the project does not fit, so that more files do. */
const NAMES = 12;
const FEWER_NAMES = 8;

/** What says most about a file goes first when it declares too much: its own functions and classes. */
function rank({ kind, depth }: Declaration): number {
  if (kind === "constant") return 3;
  if (kind === "method" || kind === "type") return 1;
  return depth === 0 ? 0 : 2;
}

function mapLine(path: string, source: string, limit: number): string {
  const all = declarationsIn(path, source);
  const shown = new Set([...all].sort((a, b) => rank(a) - rank(b)).slice(0, limit));
  const names = all.filter((it) => shown.has(it)).map((it) => `${it.name}:${it.line}`);
  return names.length ? `${path} — ${names.join(", ")}` : path;
}

/**
 * One line per file: the names it declares, not the source.
 * The agent reads this before it opens a file, the way Aider uses a repo map.
 *
 * A project that does not fit starts with the files `closest` returns, the best first. By the
 * alphabet, a large one would show its settings and its first folder, and never the file it needs.
 */
export function repoMap(
  files: Record<string, string>,
  closest: () => string[] = () => [],
  maxChars = MAX_CHARS,
): string {
  const paths = Object.keys(files)
    .filter((path) => !SKIP.test(`/${path}`) && !GENERATED.test(path))
    .sort();
  const fit = (from: Iterable<string>, names: number) => {
    const lines: string[] = [];
    let used = 0;
    for (const path of from) {
      const line = mapLine(path, files[path]!, names);
      used += line.length + 1;
      if (used > maxChars) break;
      lines.push(line);
    }
    return lines;
  };
  const lines = fit(paths, NAMES);
  if (lines.length === paths.length) return lines.join("\n");
  const known = new Set(paths);
  const best = fit(
    new Set([...closest().filter((path) => known.has(path)), ...paths]),
    FEWER_NAMES,
  );
  return [...best, `… ${best.length} of ${paths.length} files, the closest first`].join("\n");
}
