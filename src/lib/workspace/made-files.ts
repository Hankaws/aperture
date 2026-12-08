/**
 * Files a build or a setup step makes, so a fresh checkout does not have them: what a
 * `.gitignore` leaves out, and what is in a build's or a code generator's output folder. An import
 * of one that is not there proves nothing, so Imports and Types both say so instead of going red.
 */

function dirOf(path: string): string {
  const cut = path.lastIndexOf("/");
  return cut === -1 ? "" : path.slice(0, cut);
}

/**
 * A path in a build's output folder (`dist/`, `build/`, `out/`) or a code
 * generator's (`__generated__/client/` from Prisma): made by a build step and
 * usually not committed, so its absence proves nothing.
 */
export function builtOutput(path: string): boolean {
  return /(^|\/)(dist|build|out|__generated__|generated)\//.test(path);
}

/** One `.gitignore` pattern as a regular expression over a name or a path. */
function ignoreRegex(glob: string): RegExp {
  let source = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*" && glob[i + 1] === "*") {
      source += ".*";
      i += 1;
    } else if (c === "*") source += "[^/]*";
    else if (c === "?") source += "[^/]";
    else source += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${source}$`);
}

function ignoreMatches(pattern: string, rel: string): boolean {
  const anchored = pattern.startsWith("/") || pattern.replace(/\/$/, "").includes("/");
  const glob = pattern.replace(/^\//, "").replace(/\/$/, "");
  if (!glob) return false;
  const re = ignoreRegex(glob);
  const parts = rel.split("/");
  if (anchored) return parts.some((_, i) => re.test(parts.slice(0, i + 1).join("/")));
  return parts.some((part) => re.test(part));
}

/**
 * The `.gitignore` entry that leaves `path` out of the repository, from a `.gitignore` in its
 * folder or one above: `.open-next` for `hosting/.open-next/worker.js`. Such a file is made by a
 * build or a setup step, so a fresh checkout does not have it. Null when none does, or when a
 * `!` line takes it back in.
 */
export function gitignoredBy(path: string, files: Record<string, string>): string | null {
  for (const [file, text] of Object.entries(files)) {
    if (file !== ".gitignore" && !file.endsWith("/.gitignore")) continue;
    if (file.includes("node_modules/")) continue;
    const dir = dirOf(file);
    if (dir && !path.startsWith(`${dir}/`)) continue;
    const rel = dir ? path.slice(dir.length + 1) : path;
    let hit: string | null = null;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      if (line.startsWith("!")) {
        if (ignoreMatches(line.slice(1), rel)) return null;
      } else if (!hit && ignoreMatches(line, rel)) hit = line;
    }
    if (hit) return hit;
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
