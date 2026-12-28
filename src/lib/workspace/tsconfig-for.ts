/**
 * Which tsconfig governs a file, the way TypeScript's editor support decides it: the nearest
 * `tsconfig.json` in the file's folder or above. A "solution" tsconfig, which lists no files of
 * its own and only points at others through `references` (what `npm create vite` makes, with
 * `tsconfig.app.json` and `tsconfig.node.json`), hands the file to the referenced config that
 * includes it.
 *
 * Paths here are the project's own, relative and with `/`: `apps/web/src/main.tsx`.
 */
import type ts from "typescript";
import { readGlob, type Glob } from "../glob.ts";
import { dirname } from "../path-parts.ts";

type Ts = typeof ts;

type RawConfig = {
  files?: unknown;
  include?: unknown;
  exclude?: unknown;
  references?: unknown;
};

const join = (dir: string, rel: string) => normalize(dir ? `${dir}/${rel}` : rel);

/** `a/./b/../c` → `a/c`, without a leading `./` or `/`. */
function normalize(path: string): string {
  const out: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

function readConfig(ts: Ts, files: Record<string, string>, path: string): RawConfig | null {
  const raw = files[path];
  if (raw === undefined) return null;
  const parsed = ts.parseConfigFileTextToJson(`/${path}`, raw);
  return parsed.config && typeof parsed.config === "object" ? (parsed.config as RawConfig) : null;
}

const strings = (value: unknown): string[] | null =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : null;

/** One `include`/`exclude` pattern, over paths relative to the config. */
function readPattern(pattern: string): Glob {
  const p = normalize(pattern);
  // A folder or a bare name with no wildcard and no extension means everything under it.
  const last = p.split("/").at(-1) ?? "";
  const folder = !/[*?]/.test(p) && !/\.[a-z0-9]+$/i.test(last);
  return readGlob(folder ? (p ? `${p}/**/*` : "**/*") : p, { noFolder: true });
}

/** Whether the config at `configPath` takes in `path`, by its `files`, `include` and `exclude`. */
export function configIncludes(config: RawConfig, configPath: string, path: string): boolean {
  const dir = dirname(configPath);
  if (dir && !path.startsWith(`${dir}/`)) return false;
  const rel = dir ? path.slice(dir.length + 1) : path;
  const listed = strings(config.files);
  if (listed?.some((file) => normalize(file) === rel)) return true;
  const include = strings(config.include) ?? (listed ? [] : ["**/*"]);
  if (!include.some((pattern) => readPattern(pattern).test(rel))) return false;
  const exclude = strings(config.exclude) ?? ["node_modules", "bower_components", "jspm_packages"];
  return !exclude.some((pattern) => readPattern(pattern).test(rel));
}

/** A solution config: it points at others and takes in no files of its own. */
function isSolution(config: RawConfig): boolean {
  const references = Array.isArray(config.references) ? config.references : [];
  if (references.length === 0) return false;
  const listed = strings(config.files);
  const include = strings(config.include);
  return (
    (listed !== null && listed.length === 0 && (include === null || include.length === 0)) ||
    (include !== null && include.length === 0)
  );
}

/** The configs a solution config points at, as project paths. */
function referenced(
  files: Record<string, string>,
  config: RawConfig,
  configPath: string,
): string[] {
  const dir = dirname(configPath);
  const out: string[] = [];
  for (const ref of Array.isArray(config.references) ? config.references : []) {
    const target = (ref as { path?: unknown } | null)?.path;
    if (typeof target !== "string") continue;
    const path = join(dir, target);
    const file = path.endsWith(".json") ? path : join(path, "tsconfig.json");
    if (files[file] !== undefined) out.push(file);
  }
  return out;
}

/**
 * The tsconfig that governs `path`, or null when the project has none above it. For a solution
 * config, the first referenced config that includes the file; when none does, the solution config
 * itself, as before.
 */
export function configFor(ts: Ts, files: Record<string, string>, path: string): string | null {
  let dir = dirname(path);
  for (;;) {
    const candidate = dir ? `${dir}/tsconfig.json` : "tsconfig.json";
    const config = files[candidate] !== undefined ? readConfig(ts, files, candidate) : null;
    if (config) return resolveSolution(ts, files, candidate, config, path, 0);
    if (!dir) return null;
    dir = dirname(dir);
  }
}

function resolveSolution(
  ts: Ts,
  files: Record<string, string>,
  configPath: string,
  config: RawConfig,
  path: string,
  depth: number,
): string {
  if (depth > 3 || !isSolution(config)) return configPath;
  for (const ref of referenced(files, config, configPath)) {
    const child = readConfig(ts, files, ref);
    if (!child) continue;
    if (isSolution(child)) {
      const deeper = resolveSolution(ts, files, ref, child, path, depth + 1);
      if (deeper !== ref) return deeper;
      continue;
    }
    if (configIncludes(child, ref, path)) return ref;
  }
  return configPath;
}

/**
 * Whether the governing tsconfig at `configPath` includes `path` by its own
 * `files`, `include`, and `exclude`. Solution configs (`files: []` with
 * `references`) only reach here when no referenced config matched, so they
 * exclude the file as `tsc -b` does.
 */
export function configIncludesPath(
  ts: Ts,
  files: Record<string, string>,
  configPath: string,
  path: string,
): boolean {
  const config = readConfig(ts, files, configPath);
  if (!config) return true;
  if (isSolution(config)) return false;
  return configIncludes(config, configPath, path);
}
