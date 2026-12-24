/**
 * Resolve the imports a staged edit introduces against the workspace snapshot.
 *
 * The dominant agent failure is not bad syntax, it is confident reference to
 * something that does not exist: a file at a path it guessed, a named export it
 * assumed, a package the project never installed. A parse cannot catch any of
 * those because each one is perfectly well-formed code.
 *
 * Every check here is conservative by construction. A false positive on this
 * path blocks an edit that would have worked, so anything the resolver cannot
 * be certain about is silently allowed.
 */
import { parseScript } from "../parser/lezer.ts";
import { isScriptPath, stripJsonc } from "./syntax-check.ts";
import { pnpmReach, yarnReach, type Reach } from "./lockfiles.ts";
import { builtOutput, gitignoredImport } from "./made-files.ts";
import { dirname } from "../path-parts.ts";

const MAX_PARSE_CHARS = 400_000;

/**
 * The last answer per file path, for as long as the file's text is the same
 * string. The editor asks about every unchanged file again on each keystroke;
 * parsing them all again froze it on real projects. The texts it holds on to
 * have a limit too: a server reads the files of many people.
 */
type Memo<T> = { answers: Map<string, { text: string; value: T }>; chars: number };
const MEMO_MAX = 4000;
const MEMO_CHARS = 32_000_000;
function memoByText<T>(memo: Memo<T>, path: string, text: string, read: () => T): T {
  const { answers } = memo;
  const hit = answers.get(path);
  if (hit && hit.text === text) return hit.value;
  const value = read();
  const forget = (key: string) => {
    memo.chars -= answers.get(key)?.text.length ?? 0;
    answers.delete(key);
  };
  forget(path);
  answers.set(path, { text, value });
  memo.chars += text.length;
  while (answers.size > MEMO_MAX || (memo.chars > MEMO_CHARS && answers.size > 1))
    forget(answers.keys().next().value!);
  return value;
}
const importsMemo: Memo<ImportRef[]> = { answers: new Map(), chars: 0 };
const exportsMemo: Memo<ExportSet> = { answers: new Map(), chars: 0 };
const MAX_ISSUES = 4;

/** Tried in order against a relative specifier, longest-lived conventions first. */
const EXTENSIONS = [
  "",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".mts",
  ".cts",
  ".json",
  ".d.ts",
];

/**
 * TypeScript written as ES modules imports `./x.js` for the source file
 * `x.ts`: the compiled name, which is the one Node will load. These are the
 * sources each compiled extension stands for.
 */
const SOURCE_FOR: Record<string, string[]> = {
  ".js": [".ts", ".tsx", ".d.ts"],
  ".jsx": [".tsx"],
  ".mjs": [".mts", ".d.mts"],
  ".cjs": [".cts", ".d.cts"],
};

/** Subtrees whose definitions are locals, not exports. */
const OPAQUE = new Set([
  "Block",
  "ParamList",
  "ArgList",
  "ClassBody",
  "EnumBody",
  "InterfaceBody",
  "ObjectType",
  "FunctionBody",
]);

const NODE_BUILTINS = new Set([
  "assert",
  "async_hooks",
  "buffer",
  "child_process",
  "cluster",
  "console",
  "constants",
  "crypto",
  "dgram",
  "diagnostics_channel",
  "dns",
  "domain",
  "events",
  "fs",
  "http",
  "http2",
  "https",
  "inspector",
  "module",
  "net",
  "os",
  "path",
  "perf_hooks",
  "process",
  "punycode",
  "querystring",
  "readline",
  "repl",
  "stream",
  "string_decoder",
  "sys",
  "timers",
  "tls",
  "trace_events",
  "tty",
  "url",
  "util",
  "v8",
  "vm",
  "wasi",
  "worker_threads",
  "zlib",
]);

export type ImportRef = {
  spec: string;
  /** Names taken from the module; empty for namespace, default-only or side-effect imports. */
  names: string[];
  /** 1-based line of the import statement. */
  line: number;
  /**
   * A CommonJS `require("…")`. Its names are not checked: what `module.exports`
   * holds cannot be listed from the file the way ES exports can.
   */
  require?: true;
  /** Inside a `try`, where a missing module is often the point (an optional dependency, a local config). */
  guarded?: true;
  /**
   * `import type …` or `export type … from`: TypeScript erases it, so only the type
   * check reads the module. `import { type A }` is not counted: under
   * `verbatimModuleSyntax` it still loads the module.
   */
  typeOnly?: true;
};

function unquote(raw: string): string {
  return raw.replace(/^['"`]|['"`]$/g, "");
}

/** Left-hand (imported) names from an `{ a, b as c }` clause. */
function groupNames(text: string, side: "left" | "right"): string[] {
  return text
    .replace(/^\{|\}$/g, "")
    .split(",")
    .map((part) => {
      const halves = part.split(/\bas\b/);
      const pick = side === "left" ? halves[0] : (halves[1] ?? halves[0]);
      return (pick ?? "").replace(/\btype\b/g, "").trim();
    })
    .filter((name) => /^[A-Za-z_$][\w$]*$/.test(name));
}

/** The first `{` of `text` and all up to the next `}`, or null. */
function firstGroup(text: string): string | null {
  const open = text.indexOf("{");
  const close = open < 0 ? -1 : text.indexOf("}", open);
  return close < 0 ? null : text.slice(open, close + 1);
}

/** The file's imports. Callers must not change the array: it is shared while the text is unchanged. */
export function collectImports(path: string, text: string): ImportRef[] {
  return memoByText(importsMemo, path, text, () => readImports(path, text));
}

/** An `import("…")` names its module near its start; what it holds beyond this is not looked at. */
const MAX_DYNAMIC = 1_000;

function readImports(path: string, text: string): ImportRef[] {
  if (text.length > MAX_PARSE_CHARS) return [];
  let tree;
  try {
    ({ tree } = parseScript(path, text));
  } catch {
    return [];
  }
  const refs: ImportRef[] = [];
  let tries = 0;
  // The nodes come in the order of the text, so its lines are counted once.
  let line = 1;
  let counted = 0;
  const lineAt = (at: number) => {
    for (; counted < at; counted += 1) if (text[counted] === "\n") line += 1;
    return line;
  };
  tree.iterate({
    enter(node) {
      if (node.name === "TryStatement") tries += 1;
      if (node.name === "CallExpression") {
        // Only a plain require of a string: not require.resolve, not require(variable).
        const call = /^require\s*\(\s*(['"])([^'"]+)\1\s*\)$/.exec(text.slice(node.from, node.to));
        if (call?.[2]) {
          refs.push({
            spec: call[2],
            names: [],
            line: lineAt(node.from),
            require: true,
            ...(tries > 0 ? { guarded: true as const } : {}),
          });
        }
        return;
      }
      // `export … from "./x"` reads ./x as surely as an import does.
      if (
        node.name !== "ImportDeclaration" &&
        node.name !== "DynamicImport" &&
        node.name !== "ExportDeclaration"
      )
        return;
      const decl = text.slice(
        node.from,
        node.name === "DynamicImport" ? Math.min(node.to, node.from + MAX_DYNAMIC) : node.to,
      );
      if (node.name === "ExportDeclaration") {
        // Only a re-export reads another module. `export function f() { … from "x" … }`
        // spans the whole function, and its body can say `from "…"` in a string.
        // `export type * from "x"` (TypeScript 5.0) is past the grammar: its node ends before the
        // string, so the line is read from the text itself.
        const typeStar = /^export\s+type\s*\*/.test(decl);
        const reexport =
          /^export\s+(?:type\s*(?=[*{]))?(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*(['"])([^'"]+)\1/.exec(
            typeStar ? text.slice(node.from, node.from + 500) : decl,
          );
        if (!reexport?.[2]) return;
        const group = /^export\s+(?:type\s+)?(\{[^}]*\})/.exec(decl);
        refs.push({
          spec: unquote(reexport[2]),
          names: group ? groupNames(group[1]!, "left") : [],
          line: lineAt(node.from),
          ...(/^export\s+type\b/.test(decl) ? { typeOnly: true as const } : {}),
        });
        return;
      }
      const source =
        /from\s*(['"])([^'"]+)\1/.exec(decl) ??
        /\(\s*(['"])([^'"]+)\1/.exec(decl) ??
        // `import "./side-effect";` has neither a clause nor parentheses.
        /^import\s*(['"])([^'"]+)\1/.exec(decl);
      if (!source?.[2]) return;
      const group = firstGroup(decl);
      refs.push({
        spec: unquote(source[2]),
        names: group ? groupNames(group, "left") : [],
        line: lineAt(node.from),
        // Not `import type from "x"` or `import type, { a } from "x"`, which import a default named `type`.
        ...(node.name === "ImportDeclaration" &&
        /^import\s+type(?:\s+(?!from\b|,)|\s*(?=[{*]))/.test(decl)
          ? { typeOnly: true as const }
          : {}),
      });
    },
    leave(node) {
      if (node.name === "TryStatement") tries -= 1;
    },
  });
  return refs;
}

export type ExportSet = {
  names: Set<string>;
  /** True when the file's exports cannot be enumerated — every name check is then skipped. */
  unknown: boolean;
};

/** The file's exports. Callers must not change the set: it is shared while the text is unchanged. */
export function collectExports(path: string, text: string): ExportSet {
  return memoByText(exportsMemo, path, text, () => readExports(path, text));
}

function readExports(path: string, text: string): ExportSet {
  const names = new Set<string>();
  if (text.length > MAX_PARSE_CHARS) return { names, unknown: true };
  // `export * from …` forwards names this file never spells, and an object
  // destructuring export binds names the grammar does not surface here.
  const unknownShape =
    /export\s+(?:type\s*)?\*/.test(text) || /export\s+(?:const|let|var)\s*\{/.test(text);
  let parsed;
  try {
    parsed = parseScript(path, text);
  } catch {
    return { names, unknown: true };
  }
  const { tree, whole } = parsed;
  let inExport = 0;
  let opaque = 0;
  tree.iterate({
    enter(node) {
      if (node.name === "ExportDeclaration") {
        inExport += 1;
        const decl = text.slice(node.from, node.to);
        if (/^export\s+default\b/.test(decl)) names.add("default");
        // One inside another (in a namespace) is in the outer one's text, and no export of the file.
        const group = inExport === 1 ? firstGroup(decl) : null;
        if (group) for (const name of groupNames(group, "right")) names.add(name);
      }
      if (inExport > 0 && OPAQUE.has(node.name)) opaque += 1;
      if (
        inExport > 0 &&
        opaque === 0 &&
        (node.name === "VariableDefinition" || node.name === "TypeDefinition")
      ) {
        names.add(text.slice(node.from, node.to));
      }
    },
    leave(node) {
      if (inExport > 0 && OPAQUE.has(node.name)) opaque -= 1;
      if (node.name === "ExportDeclaration") inExport -= 1;
    },
  });
  // The grammar stops at `export { type A, B }` (inline `type`, TypeScript 4.5), so the list is read
  // from the text as well. A name found this way can only quiet a report, never cause one.
  const closed = text.slice(0, text.lastIndexOf("}") + 1);
  for (const list of closed.matchAll(/\bexport\s+(?:type\s+)?(\{[^}]*\})/g))
    for (const name of groupNames(list[1]!, "right")) names.add(name);
  return { names, unknown: unknownShape || !whole };
}

/** Join and flatten `.`/`..` without touching the host filesystem. */
/** Whether `rel`, taken from the folder `base`, climbs above the project's root. */
function escapesRoot(base: string, rel: string): boolean {
  let depth = 0;
  for (const part of `${base}/${rel}`.split("/")) {
    if (part === "" || part === ".") continue;
    depth += part === ".." ? -1 : 1;
    if (depth < 0) return true;
  }
  return false;
}

export function joinPath(base: string, rel: string): string {
  const out: string[] = [];
  for (const part of `${base}/${rel}`.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

type TsResolve = {
  /** `paths` in their common single-wildcard form, as [prefix, folder prefix in the project], longest prefix first. */
  aliases: Array<[string, string]>;
  /** `paths` with no wildcard, as [the exact import, its target in the project]: `@core/shared/gql`. */
  exact: Array<[string, string]>;
  /** The folder bare specifiers are looked for in first (`baseUrl`), or null when none is set. */
  baseDir: string | null;
};

const NO_RESOLVE: TsResolve = { aliases: [], exact: [], baseDir: null };
/** By tsconfig, with every file it was read from: it is read again when one of them changed. */
const tsconfigMemo = new WeakMap<
  Record<string, string>,
  Map<string, { read: Map<string, string | undefined>; value: TsResolve }>
>();

/** The `tsconfig.json` nearest `fromPath`, walking up to the project's root: the one TypeScript uses for it. */
function nearestTsconfig(files: Record<string, string>, fromPath: string): string | null {
  for (let dir = fromPath ? dirname(fromPath) : ""; ; dir = dirname(dir)) {
    const path = dir ? `${dir}/tsconfig.json` : "tsconfig.json";
    if (files[path] !== undefined) return path;
    if (!dir) return null;
  }
}

type TsconfigJson = {
  extends?: string | string[];
  compilerOptions?: { paths?: Record<string, string[]>; baseUrl?: string };
};

function parseTsconfig(raw: string): TsconfigJson | null {
  try {
    // tsconfig carries comments far more often than not; a strict parse here
    // silently drops every alias and turns `@/lib/x` into a phantom package.
    return JSON.parse(stripJsonc(raw)) as TsconfigJson;
  } catch {
    return null;
  }
}

/**
 * The tsconfig at `path` and those it `extends` in the project, nearest first: an Nx app's
 * `tsconfig.json` extends `../../tsconfig.base.json`, where its `paths` are. A shared config
 * from a package (`@tsconfig/node20`) is not in the project and is skipped.
 */
function tsconfigChain(
  files: Record<string, string>,
  path: string,
  read: Map<string, string | undefined>,
): Array<{ path: string; json: TsconfigJson }> {
  const chain: Array<{ path: string; json: TsconfigJson }> = [];
  const visit = (at: string, depth: number) => {
    if (depth > 5 || read.has(at)) return;
    const raw = files[at];
    read.set(at, raw);
    const json = raw === undefined ? null : parseTsconfig(raw);
    if (!json) return;
    chain.push({ path: at, json });
    const parents =
      typeof json.extends === "string"
        ? [json.extends]
        : Array.isArray(json.extends)
          ? json.extends
          : [];
    // Later entries of an `extends` list win over earlier ones, so they are nearer.
    for (const parent of [...parents].reverse()) {
      if (typeof parent !== "string" || !parent.startsWith(".")) continue;
      const target = joinPath(dirname(at), parent);
      visit(target.endsWith(".json") ? target : `${target}.json`, depth + 1);
    }
  };
  visit(path, 0);
  return chain;
}

function readTsconfig(
  files: Record<string, string>,
  path: string,
  read: Map<string, string | undefined>,
): TsResolve {
  const chain = tsconfigChain(files, path, read);
  if (chain.length === 0) return NO_RESOLVE;
  // As TypeScript reads them: `paths` from the nearest config that sets them, `baseUrl` likewise.
  const withPaths = chain.find((entry) => entry.json.compilerOptions?.paths !== undefined);
  const withBase = chain.find((entry) => typeof entry.json.compilerOptions?.baseUrl === "string");
  const baseDir = withBase
    ? joinPath(dirname(withBase.path), withBase.json.compilerOptions!.baseUrl!)
    : null;
  // `paths` are relative to `baseUrl` when it is set, else to the tsconfig that sets them.
  const base = baseDir ?? (withPaths ? dirname(withPaths.path) : "");
  const aliases: Array<[string, string]> = [];
  const exact: Array<[string, string]> = [];
  for (const [pattern, targets] of Object.entries(withPaths?.json.compilerOptions?.paths ?? {})) {
    const target = targets?.[0];
    if (typeof target !== "string") continue;
    if (!pattern.includes("*") && !target.includes("*")) {
      exact.push([pattern, joinPath(base, target)]);
      continue;
    }
    if (!pattern.endsWith("/*") || !(target === "*" || target.endsWith("/*"))) continue;
    const folder = joinPath(base, target.slice(0, -1));
    aliases.push([pattern.slice(0, -1), folder ? `${folder}/` : ""]);
  }
  // The longest prefix wins, as in TypeScript: `@core/shared/ui/` before `@core/`.
  aliases.sort((a, b) => b[0].length - a[0].length);
  return { aliases, exact, baseDir };
}

/** How the tsconfig nearest `fromPath` resolves non-relative imports. */
function tsResolveFor(files: Record<string, string>, fromPath: string): TsResolve {
  const path = nearestTsconfig(files, fromPath);
  if (!path) return NO_RESOLVE;
  let configs = tsconfigMemo.get(files);
  if (!configs) tsconfigMemo.set(files, (configs = new Map()));
  const hit = configs.get(path);
  if (hit && [...hit.read].every(([at, text]) => files[at] === text)) return hit.value;
  const read = new Map<string, string | undefined>();
  const value = readTsconfig(files, path, read);
  configs.set(path, { read, value });
  return value;
}

/**
 * tsconfig `paths` in their common single-wildcard form, e.g. `{"@/*": ["./src/*"]}`,
 * from the tsconfig nearest `fromPath` (the root one by default), relative to its `baseUrl`.
 */
export function readAliases(files: Record<string, string>, fromPath = ""): Array<[string, string]> {
  return tsResolveFor(files, fromPath).aliases;
}

/** Where a bare specifier would be under the tsconfig's `baseUrl`, which TypeScript looks in before packages. */
function underBaseUrl(
  fromPath: string,
  spec: string,
  files: Record<string, string>,
): string | null {
  const { baseDir } = tsResolveFor(files, fromPath);
  return baseDir === null ? null : joinPath(baseDir, spec);
}

/** The paths an import of `candidate` could be, in the order resolution tries them. */
export function candidatePaths(candidate: string): string[] {
  const out = EXTENSIONS.map((ext) => `${candidate}${ext}`);
  const compiled = /\.(?:m|c)?jsx?$/.exec(candidate)?.[0];
  if (compiled) {
    const stem = candidate.slice(0, -compiled.length);
    for (const ext of SOURCE_FOR[compiled] ?? []) out.push(`${stem}${ext}`);
  }
  for (const ext of EXTENSIONS.slice(1)) out.push(`${candidate}/index${ext}`);
  return out;
}

function resolveInWorkspace(candidate: string, files: Record<string, string>): string | null {
  return candidatePaths(candidate).find((path) => files[path] !== undefined) ?? null;
}

/**
 * Where an import from `fromPath` could point in the project, in the order
 * resolution tries them: for a relative path or a tsconfig alias. Null for a
 * package, a built-in, or anything else resolution does not look for as a file.
 */
export function importCandidates(
  fromPath: string,
  rawSpec: string,
  files: Record<string, string>,
): string[] | null {
  const spec = rawSpec.split("?")[0]!;
  if (!spec) return null;
  if (spec.startsWith(".")) {
    if (escapesRoot(dirname(fromPath), spec)) return null;
    return candidatePaths(joinPath(dirname(fromPath), spec));
  }
  const exact = tsResolveFor(files, fromPath).exact.find(([pattern]) => pattern === spec);
  if (exact) return candidatePaths(exact[1]);
  for (const [prefix, target] of readAliases(files, fromPath)) {
    if (spec.startsWith(prefix)) return candidatePaths(`${target}${spec.slice(prefix.length)}`);
  }
  const based = isBare(spec) ? underBaseUrl(fromPath, spec, files) : null;
  return based === null ? null : candidatePaths(based);
}

/** A specifier that names a package or a `baseUrl` path rather than a file, a built-in or a URL. */
function isBare(spec: string): boolean {
  return !(
    spec.startsWith(".") ||
    spec.startsWith("/") ||
    spec.startsWith("#") ||
    spec.startsWith("@/") ||
    spec.startsWith("node:") ||
    /^[a-z]+:/i.test(spec) ||
    NODE_BUILTINS.has(spec.split("/")[0]!)
  );
}

export type Resolution =
  | { kind: "file"; path: string }
  | { kind: "external"; pkg: string }
  /** Not there: `path` is the project path it was looked for at, as a relative import or an alias names it. */
  | { kind: "missing"; path: string }
  | { kind: "unknown" };

export function resolveSpecifier(
  fromPath: string,
  rawSpec: string,
  files: Record<string, string>,
): Resolution {
  // `./styles.css?url`, `./w?worker`, `./f?raw` — the query is a bundler
  // instruction, not part of the path.
  const spec = rawSpec.split("?")[0]!;
  if (!spec) return { kind: "unknown" };
  if (spec.startsWith(".")) {
    // Above the project's root (a package checked on its own in a monorepo): not in view, so not judged.
    if (escapesRoot(dirname(fromPath), spec)) return { kind: "unknown" };
    const target = joinPath(dirname(fromPath), spec);
    const hit = resolveInWorkspace(target, files);
    return hit
      ? { kind: "file", path: hit }
      : builtOutput(target)
        ? { kind: "unknown" }
        : { kind: "missing", path: target };
  }
  const exact = tsResolveFor(files, fromPath).exact.find(([pattern]) => pattern === spec);
  if (exact) {
    const hit = resolveInWorkspace(exact[1], files);
    return hit
      ? { kind: "file", path: hit }
      : builtOutput(exact[1])
        ? { kind: "unknown" }
        : { kind: "missing", path: exact[1] };
  }
  for (const [prefix, target] of readAliases(files, fromPath)) {
    if (!spec.startsWith(prefix)) continue;
    const where = `${target}${spec.slice(prefix.length)}`;
    const hit = resolveInWorkspace(where, files);
    return hit
      ? { kind: "file", path: hit }
      : builtOutput(where)
        ? { kind: "unknown" }
        : { kind: "missing", path: where };
  }
  // `baseUrl`: `lib/x` or `const/abis/A.json` is a project file before it is a package.
  const based = isBare(spec) ? underBaseUrl(fromPath, spec, files) : null;
  if (based !== null) {
    const hit = resolveInWorkspace(based, files);
    if (hit) return { kind: "file", path: hit };
  }
  // `fs/promises`, `stream/web`: a built-in's own entry points.
  if (spec.startsWith("node:") || NODE_BUILTINS.has(spec.split("/")[0]!))
    return { kind: "unknown" };
  // `#utils`: the package's own `imports` map, not a package.
  if (spec.startsWith("#")) return { kind: "unknown" };
  if (spec.startsWith("/") || /^[a-z]+:/i.test(spec)) return { kind: "unknown" };
  // An npm scope is `@scope/name`; a bare `@/…` is someone's path alias that
  // this workspace did not declare, so there is nothing to check it against.
  if (spec.startsWith("@/")) return { kind: "unknown" };
  const pkg = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]!;
  return { kind: "external", pkg };
}

/**
 * Every package the project can import: the dependencies of every
 * `package.json` in it (a monorepo hoists them to where any package can reach
 * them), the names of its own workspace packages, and those `outside` it (the
 * `package.json` files above a package checked on its own). Null when the
 * project has no `package.json`: then nothing is known, and nothing is judged.
 */
const declaredMemo = new WeakMap<
  Record<string, string>,
  { texts: string[]; names: Set<string> | null }
>();
function declaredPackages(
  files: Record<string, string>,
  outside: readonly string[] = [],
): Set<string> | null {
  const texts: string[] = [];
  for (const [path, raw] of Object.entries(files)) {
    if (
      (path === "package.json" || path.endsWith("/package.json")) &&
      !path.includes("node_modules/")
    )
      texts.push(raw);
  }
  // Read again only when a package.json changed: the editor asks on every keystroke.
  const hit = declaredMemo.get(files);
  let names: Set<string> | null;
  if (hit && hit.texts.length === texts.length && hit.texts.every((t, i) => t === texts[i]))
    names = hit.names;
  else {
    names = null;
    for (const raw of texts) {
      try {
        const pkg = JSON.parse(raw) as Record<string, unknown>;
        names ??= new Set<string>();
        if (typeof pkg.name === "string") names.add(pkg.name);
        for (const field of [
          "dependencies",
          "devDependencies",
          "peerDependencies",
          "optionalDependencies",
        ]) {
          const deps = pkg[field];
          if (deps && typeof deps === "object")
            for (const name of Object.keys(deps)) names.add(name);
        }
      } catch {
        // An unreadable package.json lists nothing.
      }
    }
    declaredMemo.set(files, { texts, names });
  }
  if (!names) return null;
  return outside.length === 0 ? names : new Set([...names, ...outside]);
}

/** Whether the project declares `pkg`; null when it has no package.json, so nothing is known. */
export function packageDeclared(pkg: string, files: Record<string, string>): boolean | null {
  const names = declaredPackages(files);
  return names ? isDeclared(pkg, names) : null;
}

type NpmLock = {
  packages?: Record<
    string,
    {
      dependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
    }
  >;
};
const lockMemo = new Map<string, NpmLock | null>();

function readLock(text: string): NpmLock | null {
  if (!lockMemo.has(text)) {
    if (lockMemo.size > 4) lockMemo.clear();
    let lock: NpmLock | null = null;
    try {
      const parsed = JSON.parse(text) as NpmLock;
      lock = parsed && typeof parsed.packages === "object" ? parsed : null;
    } catch {
      // An unreadable lockfile says nothing.
    }
    lockMemo.set(text, lock);
  }
  return lockMemo.get(text) ?? null;
}

/**
 * The declared package that installs `pkg` for `fromPath`, and whether the import finds it, by the
 * lockfile nearest above it. npm (`package-lock.json` or `npm-shrinkwrap.json`, lockfile version 2
 * or 3): `pkg` is installed where the import looks, and a package the project declares depends on
 * it. Expo 51 to 54 depend on `@expo/vector-icons`, so an app on them that imports it without
 * declaring it runs, until a release drops it (Expo 58 did). pnpm and Yarn: see `lockfiles.ts`;
 * by default they keep it to its dependents, so the import fails. The import is red either way;
 * this only says why. Null when no lockfile shows that.
 */
function installedThrough(
  pkg: string,
  fromPath: string,
  files: Record<string, string>,
  declared: Set<string>,
): Reach | null {
  let dir = fromPath.includes("/") ? fromPath.slice(0, fromPath.lastIndexOf("/")) : "";
  for (;;) {
    const at = (name: string) => files[dir ? `${dir}/${name}` : name];
    const text = at("package-lock.json") ?? at("npm-shrinkwrap.json");
    if (text !== undefined) {
      const through = npmThrough(text, pkg, fromPath, dir, declared);
      return through ? { kind: "runs", through, manager: "npm" } : null;
    }
    const pnpm = at("pnpm-lock.yaml");
    if (pnpm !== undefined)
      return pnpm
        ? pnpmReach(pnpm, pkg, declared, at(".npmrc") ?? "", at("pnpm-workspace.yaml") ?? "")
        : null;
    const yarn = at("yarn.lock");
    if (yarn !== undefined)
      return yarn ? yarnReach(yarn, pkg, declared, at(".yarnrc.yml") ?? "") : null;
    if (!dir) return null;
    dir = dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : "";
  }
}

/** The declared package that installs `pkg` where `fromPath` imports it from, by an npm lockfile in `dir`. */
function npmThrough(
  text: string,
  pkg: string,
  fromPath: string,
  dir: string,
  declared: Set<string>,
): string | null {
  const entries = readLock(text)?.packages;
  if (!entries) return null;
  // Where the import looks: node_modules in the file's folder and each one above, up to the lockfile's.
  const rel = fromPath.slice(dir ? dir.length + 1 : 0);
  const folders = [""];
  for (const part of rel.split("/").slice(0, -1)) {
    const last = folders.at(-1)!;
    folders.push(last ? `${last}/${part}` : part);
  }
  const where = (name: string) =>
    folders.map((f) => (f ? `${f}/node_modules/${name}` : `node_modules/${name}`));
  if (!where(pkg).some((key) => entries[key] !== undefined)) return null;
  for (const name of declared) {
    for (const key of where(name)) {
      const entry = entries[key];
      if (
        entry?.dependencies?.[pkg] ??
        entry?.optionalDependencies?.[pkg] ??
        entry?.peerDependencies?.[pkg]
      )
        return name;
    }
  }
  return null;
}

/**
 * What an undeclared import's finding adds about why it works, or why it does not.
 * A type-only import never runs, so it speaks of the type check instead.
 */
function reachNote(reach: Reach | null, typeOnly = false): string {
  if (!reach) return "";
  if (reach.kind === "runs")
    return typeOnly
      ? `. Only its types are imported, and the type check finds them only because "${reach.through}" depends on it, so add it to package.json`
      : `. It runs only because "${reach.through}" depends on it, so add it to package.json`;
  const finder = typeOnly ? "the type check" : "this import";
  return reach.manager === "pnpm"
    ? `. "${reach.through}" depends on it, but pnpm installs it only for "${reach.through}", so ${finder} cannot find it: add it to package.json`
    : `. "${reach.through}" depends on it, but Yarn lets only "${reach.through}" reach it, so ${finder} cannot find it: add it to package.json`;
}

/** A package counts as declared through its types too: `vscode` comes with `@types/vscode`, `@a/b` with `@types/a__b`. */
function isDeclared(pkg: string, names: Set<string>): boolean {
  if (names.has(pkg)) return true;
  const types = pkg.startsWith("@") ? `@types/${pkg.slice(1).replace("/", "__")}` : `@types/${pkg}`;
  return names.has(types);
}

/**
 * Problems with what `path` imports, given the snapshot it will live in.
 *
 * Silent when it cannot be sure: no `package.json` means bare specifiers go
 * unchecked, and a target whose exports cannot be enumerated skips name checks.
 * `outside` names packages declared above the project's root (see
 * `declaredPackages`).
 */
export function importIssues(
  path: string,
  files: Record<string, string>,
  outside: readonly string[] = [],
): string[] {
  const text = files[path];
  if (text === undefined || !isScriptPath(path)) return [];
  const packages = declaredPackages(files, outside);
  const issues = new Set<string>();
  const reaches = new Map<string, Reach | null>();
  const reachOf = (pkg: string, declared: Set<string>) => {
    if (!reaches.has(pkg)) reaches.set(pkg, installedThrough(pkg, path, files, declared));
    return reaches.get(pkg)!;
  };
  for (const ref of collectImports(path, text)) {
    if (issues.size >= MAX_ISSUES) break;
    if (ref.guarded) continue;
    const resolved = resolveSpecifier(path, ref.spec, files);
    if (resolved.kind === "missing") {
      // A relative import, or an alias to a project path (`#/i18n/declaration` for `src/*`).
      const entry = gitignoredImport(resolved.path, files);
      issues.add(
        entry
          ? `${ref.require ? "requires" : "imports"} "${ref.spec}" at line ${ref.line}, which is not in the repository: .gitignore leaves out "${entry}", so something must make it first (a build or a setup step)`
          : `${ref.require ? "requires" : "imports"} "${ref.spec}" at line ${ref.line}, which does not exist in the project`,
      );
      continue;
    }
    if (resolved.kind === "external") {
      if (packages && !isDeclared(resolved.pkg, packages)) {
        issues.add(
          `${ref.require ? "requires" : "imports"} "${resolved.pkg}" at line ${ref.line}, which is not in package.json` +
            reachNote(reachOf(resolved.pkg, packages), ref.typeOnly),
        );
      }
      continue;
    }
    if (resolved.kind !== "file" || ref.names.length === 0) continue;
    if (resolved.path === path) continue;
    const target = files[resolved.path];
    if (target === undefined || !isScriptPath(resolved.path)) continue;
    const exported = collectExports(resolved.path, target);
    if (exported.unknown) continue;
    // A JavaScript file's types are declared beside it (`server.js` and `server.d.ts`): TypeScript reads both.
    const typings = declarationFor(resolved.path, files);
    const declared = typings ? collectExports(typings, files[typings]!) : null;
    if (declared?.unknown) continue;
    for (const name of ref.names) {
      if (!exported.names.has(name) && !declared?.names.has(name)) {
        issues.add(
          `imports { ${name} } from "${ref.spec}" at line ${ref.line}, which does not export it`,
        );
      }
    }
  }
  return [...issues].slice(0, MAX_ISSUES);
}

/** The declaration file beside a JavaScript module, when the snapshot has one. */
export function declarationFor(path: string, files: Record<string, string>): string | null {
  const ext = /\.(?:m|c)?jsx?$/.exec(path)?.[0];
  if (!ext) return null;
  const stem = path.slice(0, -ext.length);
  const typings =
    ext === ".mjs" ? `${stem}.d.mts` : ext === ".cjs" ? `${stem}.d.cts` : `${stem}.d.ts`;
  return files[typings] !== undefined ? typings : null;
}

/** Files that still exist after the change and imported one of `deleted` before it. */
export function importersOf(
  before: Record<string, string>,
  after: Record<string, string>,
  deleted: string[],
): string[] {
  const gone = new Set(deleted);
  return Object.keys(before)
    .filter((path) => after[path] !== undefined && isScriptPath(path))
    .filter((path) =>
      collectImports(path, before[path]!).some((ref) => {
        const hit = resolveSpecifier(path, ref.spec, before);
        return hit.kind === "file" && gone.has(hit.path);
      }),
    )
    .sort();
}
