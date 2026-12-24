/**
 * Files a build or a setup step makes, so a fresh checkout does not have them: what a
 * `.gitignore` leaves out, and what is in a build's or a code generator's output folder. An import
 * of one that is not there proves nothing, so Imports and Types both say so instead of going red.
 */

import { globEnds, readGlob } from "../glob.ts";
import { dirname } from "../path-parts.ts";

/**
 * A path in a build's output folder (`dist/`, `build/`, `out/`) or a code
 * generator's (`__generated__/client/` from Prisma): made by a build step and
 * usually not committed, so its absence proves nothing.
 */
export function builtOutput(path: string): boolean {
  return /(^|\/)(dist|build|out|__generated__|generated)\//.test(path);
}

/** One line of a `.gitignore`, ready to match. */
type Ignore = {
  line: string;
  /** `!line`: taken back in. */
  back: boolean;
  /** Whether it leaves out the path, or a folder on its way. */
  takes: (path: string) => boolean;
  /** What a look at one character of a path costs, about: the stars are what takes time. */
  cost: number;
};

/** One `.gitignore` as read, and what it said about each path so far. */
type IgnoreFile = { ignores: Ignore[]; said: Map<string, string | null> };

/** Lines read of one `.gitignore`: real ones stay far below. */
const MAX_LINES = 2_000;
/** For all the missing files that one project is asked about: about half a second at the most. */
const MAX_WORK = 200_000_000;
/** Reading one character of a `.gitignore`, next to looking at one of a path. */
const READ_COST = 100;
/** One project's `.gitignore` files by their text, and the work left for them. */
type Reading = { files: Map<string, IgnoreFile>; work: number };
const readings = new WeakMap<Record<string, string>, Reading>();

function parseIgnore(raw: string): Ignore | null {
  const line = raw.trim();
  if (!line || line.startsWith("#")) return null;
  const back = line.startsWith("!");
  const pattern = (back ? line.slice(1) : line).replace(/\/$/, "");
  const glob = pattern.replace(/^\//, "");
  if (!glob) return null;
  const cost = 1 + [...glob].filter((char) => char === "*" || char === "?").length;
  // Without a slash in it, it is about a name at any depth; with one, about a path.
  if (!pattern.includes("/")) {
    const name = readGlob(glob);
    return { line, back, takes: (path) => path.split("/").some((part) => name.test(part)), cost };
  }
  const ends = globEnds(glob);
  const takes = (path: string) =>
    ends(path).some((end, i) => end === 1 && (i === path.length || path[i] === "/"));
  return { line, back, takes, cost };
}

/** What a `.gitignore` says about a path: the line that leaves it out, "" when it is taken back in, or null. */
function saidOf(text: string, path: string, reading: Reading): string | null {
  let file = reading.files.get(text);
  if (!file) {
    reading.work -= text.length * READ_COST;
    if (reading.work < 0) return null;
    const ignores = text.split(/\r?\n/, MAX_LINES).map(parseIgnore);
    file = { ignores: ignores.filter((ignore) => ignore !== null), said: new Map() };
    reading.files.set(text, file);
  }
  let said = file.said.get(path) ?? null;
  if (file.said.has(path)) return said;
  for (const { line, back, takes, cost } of file.ignores) {
    if (!back && said !== null) continue;
    reading.work -= cost * path.length;
    if (reading.work < 0) return null;
    if (!takes(path)) continue;
    said = back ? "" : line;
    if (back) break;
  }
  file.said.set(path, said);
  return said;
}

/**
 * The `.gitignore` entry that leaves `path` out of the repository, from a `.gitignore` in its
 * folder or one above: `.open-next` for `hosting/.open-next/worker.js`. Such a file is made by a
 * build or a setup step, so a fresh checkout does not have it. Null when none does, or when a
 * `!` line takes it back in.
 */
export function gitignoredBy(path: string, files: Record<string, string>): string | null {
  let reading = readings.get(files);
  if (!reading) readings.set(files, (reading = { files: new Map(), work: MAX_WORK }));
  for (const [file, text] of Object.entries(files)) {
    if (file !== ".gitignore" && !file.endsWith("/.gitignore")) continue;
    if (file.includes("node_modules/")) continue;
    const dir = dirname(file);
    if (dir && !path.startsWith(`${dir}/`)) continue;
    const said = saidOf(text, dir ? path.slice(dir.length + 1) : path, reading);
    if (said !== null) return said || null;
  }
  return null;
}

/**
 * The `.gitignore` entry that leaves out what an import names, as written without its extension:
 * `src/i18n/declaration` is left out by `src/i18n/declaration.ts`. Null when none does.
 */
export function gitignoredImport(target: string, files: Record<string, string>): string | null {
  for (const ending of [
    "",
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".mjs",
    ".json",
    "/index.ts",
    "/index.js",
  ]) {
    const entry = gitignoredBy(`${target}${ending}`, files);
    if (entry) return entry;
  }
  return null;
}
