/**
 * The TypeScript compiler, run on a project held in memory: what the "Types"
 * check reports once it is real `tsc`, not the light check.
 *
 * Works the same in the browser's worker (tsc.worker.ts) and in Node tests:
 * the compiler module and the standard library files are passed in, so this
 * file imports neither.
 *
 * A project in the editor has its own files and no node_modules. So a package
 * import is typed `any` instead of failing, and so are the globals that come
 * from packages (Node's `process`, a test runner's `describe`). What is left
 * is what `tsc` says about the project's own code.
 */
import type ts from "typescript";
import { parseErrorLines } from "./ts-parse.ts";

type Ts = typeof ts;

/** `syntax`: reported by TypeScript's parser, not its type checker. */
export type TscDiagnostic = { line: number; code: number; message: string; syntax?: true };

export type TscResult =
  | { ok: true; diagnostics: Record<string, TscDiagnostic[]>; files: number }
  | { ok: false; reason: string };

/** Projects bigger than this are left to the light check: the compiler would take too long in a tab. */
export const TSC_LIMITS = { files: 600, bytes: 4_000_000 } as const;

/** How big a project the compiler takes on, and where, for the message when it is too big. */
export type TscLimits = { files: number; bytes: number; where?: string };

export const SHIM_PATH = "/__aperture__/ambient.d.ts";

/**
 * The asset imports a bundler handles, JSX elements without React's types,
 * a test runner's globals and Node's CommonJS ones are `any`. A script, not a module: in a module,
 * `declare module` would augment instead of declare.
 */
export const SHIM = `declare module "*.css";
declare module "*.scss";
declare module "*.svg";
declare module "*.png";
declare module "*.jpg";
declare module "*.webp";
declare module "*.json";
declare namespace JSX {
  interface IntrinsicElements { [name: string]: any }
}
declare var describe: any, it: any, test: any, expect: any, vi: any, jest: any;
declare var beforeAll: any, afterAll: any, beforeEach: any, afterEach: any;
declare var __dirname: string, __filename: string, global: any;
`;

/**
 * React Native's globals, which its own types declare: added to the shim for a package that
 * declares `react-native` or `expo` but is not installed, so `__DEV__` is not "cannot find name"
 * there. Anywhere else it stays an error: a typo of a real name is worth catching.
 */
export const REACT_NATIVE_SHIM = `declare var __DEV__: boolean;
declare var ErrorUtils: any;
`;

/** Whether a package.json's text declares React Native (directly or through Expo). */
export function declaresReactNative(packageJson: string | undefined): boolean {
  if (!packageJson) return false;
  try {
    const manifest = JSON.parse(packageJson) as Partial<
      Record<"dependencies" | "devDependencies" | "peerDependencies", Record<string, unknown>>
    >;
    return (["dependencies", "devDependencies", "peerDependencies"] as const).some(
      (field) => manifest[field]?.["react-native"] !== undefined || manifest[field]?.expo !== undefined,
    );
  } catch {
    return false;
  }
}

/**
 * Errors that only say a package's types are missing: Node's globals, a test
 * runner's, a `NodeJS.` namespace. They would fail every Node project here,
 * and installing the package would make them go away.
 */
export function missingPackageTypes(diagnostic: ts.Diagnostic, text: string, from?: string): boolean {
  // An import tsc cannot resolve is typed `any`. For a package that is all it can be
  // here; a missing relative file is a real error (and the Imports check says so too),
  // unless it is above the project's root, where nothing is in view to check it against.
  if (diagnostic.code === 2307 || diagnostic.code === 2792) {
    const name = /module '([^']+)'/.exec(text)?.[1] ?? "";
    if (name.startsWith(".") && from !== undefined) return climbsOut(from, name);
    return name !== "" && !name.startsWith(".") && !name.startsWith("/");
  }
  if ([2580, 2582, 2591, 2593, 2688, 2875, 7016].includes(diagnostic.code)) return true;
  return diagnostic.code === 2503 && /'NodeJS'/.test(text);
}

/** Whether `spec`, imported from the file `from`, points above the project's root. */
function climbsOut(from: string, spec: string): boolean {
  let depth = from.split("/").length - 1;
  for (const part of spec.split("/")) {
    if (part === "" || part === ".") continue;
    depth += part === ".." ? -1 : 1;
    if (depth < 0) return true;
  }
  return false;
}

const DEFAULTS = {
  target: "ES2022",
  module: "ESNext",
  moduleResolution: "Bundler",
  jsx: "react-jsx",
  strict: true,
  esModuleInterop: true,
  allowImportingTsExtensions: true,
  resolveJsonModule: true,
};

export function isTsPath(path: string): boolean {
  return /\.(ts|tsx|mts|cts)$/i.test(path) && !/(^|\/)node_modules\//.test(path);
}

/**
 * Files outside the project that the compiler may read: the installed
 * packages under node_modules, on a machine that has them (a CI runner).
 * Paths are absolute in the compiler's view, e.g. `/node_modules/react/index.d.ts`.
 */
export type InstalledFiles = {
  read(path: string): string | undefined;
  isFile(path: string): boolean;
  isDirectory(path: string): boolean;
  folders(path: string): string[];
  /**
   * Where a linked package really is, in the same `/node_modules/…` view. pnpm links
   * `node_modules/vitest` into `node_modules/.pnpm/…`, where vitest's own dependencies sit
   * beside it and not at the top. Without this the compiler looks for them from the link,
   * finds none, and reports errors `tsc` would not.
   */
  realpath?(path: string): string;
  /**
   * Whether the packages a folder's own `package.json` declares are installed (`""` is the
   * project's root). A monorepo package nobody installed is checked as an uninstalled project is,
   * with its packages typed loosely, rather than red for every callback their types would type.
   */
  packageInstalled?(dir: string): boolean;
};

/**
 * A path inside an installed `node_modules`, at the top or in a package of a monorepo
 * (`/apps/web/node_modules/…`): read from disk, not from the project's files.
 */
const isInstalledPath = (name: string) =>
  name === "/node_modules" || name.startsWith("/node_modules/") || name.endsWith("/node_modules") || name.includes("/node_modules/");

/**
 * A tsconfig's options, or sensible defaults: `tsconfig.json` unless another is named (a
 * monorepo package's, or the `tsconfig.app.json` a solution config points at, see
 * `tsconfig-for.ts`). Relative paths in it resolve from its own folder. `extends` is followed
 * through the project's files, and through the installed packages when there are some, as `tsc`
 * does, so a shared config brings its options (a module resolution, a custom condition the
 * project's imports need) instead of the defaults standing in for them.
 */
export function compilerOptions(
  ts: Ts,
  files: Record<string, string>,
  opts: { installed?: boolean | InstalledFiles; config?: string } = {},
): ts.CompilerOptions {
  const configPath = opts.config ?? "tsconfig.json";
  const dir = configPath.includes("/") ? `/${configPath.slice(0, configPath.lastIndexOf("/"))}` : "/";
  const raw = files[configPath];
  let json: Record<string, unknown> = DEFAULTS;
  let extended: ts.CompilerOptions | null = null;
  if (raw !== undefined) {
    const parsed = ts.parseConfigFileTextToJson(`/${configPath}`, raw);
    const config = parsed.config as { compilerOptions?: Record<string, unknown>; extends?: unknown } | undefined;
    const options = config?.compilerOptions;
    if (options && typeof options === "object") json = { ...DEFAULTS, ...options };
    if (config?.extends !== undefined) {
      extended = followExtends(ts, files, raw, typeof opts.installed === "object" ? opts.installed : undefined, configPath);
    }
  }
  const options = extended
    ? { ...ts.convertCompilerOptionsFromJson(DEFAULTS, dir).options, ...extended }
    : ts.convertCompilerOptionsFromJson(json, dir).options;
  return {
    ...options,
    noEmit: true,
    skipLibCheck: true,
    // `types` would name packages that are not here, and a callback handed to an untyped
    // package (an http server, an Express route) has no type to take its parameters from,
    // so every one would be an error. With the packages installed, the project's own
    // settings stand: they are what its `tsc` runs with.
    ...(opts.installed ? {} : { types: [], typeRoots: [], noImplicitAny: false }),
    composite: false,
    incremental: false,
    declaration: false,
    emitDeclarationOnly: false,
  };
}

/**
 * The options a tsconfig ends up with once its `extends` chain is read from the project and, when
 * there is one, its install. A shared config from a package that is not installed is left out.
 */
function followExtends(
  ts: Ts,
  files: Record<string, string>,
  raw: string,
  installed: InstalledFiles | undefined,
  configPath: string,
): ts.CompilerOptions | null {
  const read = (name: string) =>
    isInstalledPath(name) ? installed?.read(name) : files[name.replace(/^\//, "")];
  const host: ts.ParseConfigHost = {
    useCaseSensitiveFileNames: true,
    // Which files are in the program is decided elsewhere; only the options are wanted here.
    readDirectory: () => [],
    fileExists: (name) => read(name) !== undefined,
    readFile: read,
  };
  try {
    const fileName = `/${configPath}`;
    const dir = fileName.slice(0, fileName.lastIndexOf("/")) || "/";
    const source = ts.parseJsonText(fileName, raw);
    return ts.parseJsonSourceFileConfigFileContent(source, host, dir, undefined, fileName).options;
  } catch {
    return null;
  }
}

/** The standard library files a set of options needs, following `/// <reference lib>` between them. */
export function libFilesFor(ts: Ts, options: ts.CompilerOptions, read: (name: string) => string | undefined): Map<string, string> {
  const roots = options.lib?.length ? options.lib : [ts.getDefaultLibFileName(options)];
  const out = new Map<string, string>();
  const queue = roots.map((name) => name.toLowerCase());
  while (queue.length > 0) {
    const name = queue.shift()!;
    if (out.has(name)) continue;
    const text = read(name);
    if (text === undefined) continue;
    out.set(name, text);
    for (const match of text.matchAll(/\/\/\/\s*<reference\s+lib="([^"]+)"/g)) {
      queue.push(`lib.${match[1]!.toLowerCase()}.d.ts`);
    }
  }
  return out;
}

/**
 * Fetches the library files `options` need through `load` (each name once,
 * kept in `texts`), following `/// <reference lib>` until the set is whole,
 * and returns them as `libFilesFor` would. `load` is undefined for a name
 * the compiler does not ship.
 */
export async function loadLibFiles(
  ts: Ts,
  options: ts.CompilerOptions,
  texts: Map<string, string>,
  load: (name: string) => (() => Promise<string>) | undefined,
): Promise<Map<string, string>> {
  for (;;) {
    const missing: Array<[string, () => Promise<string>]> = [];
    libFilesFor(ts, options, (name) => {
      const text = texts.get(name);
      const loader = text === undefined ? load(name) : undefined;
      if (loader) missing.push([name, loader]);
      return text;
    });
    if (missing.length === 0) break;
    await Promise.all(missing.map(async ([name, loader]) => texts.set(name, await loader())));
  }
  return libFilesFor(ts, options, (name) => texts.get(name));
}

/** Library files parse once and are reused across checks. */
export type TscCache = Map<string, { text: string; file: ts.SourceFile }>;

/**
 * Type-checks the whole project and returns what `tsc` reports in `paths`.
 * Every TypeScript file is in the program, so a change that breaks a caller
 * in another file shows up when that file is asked about.
 */
export function checkProject(
  ts: Ts,
  files: Record<string, string>,
  paths: string[],
  libs: Map<string, string>,
  options: ts.CompilerOptions,
  cache: TscCache = new Map(),
  limits: TscLimits = TSC_LIMITS,
  installed?: InstalledFiles,
  rootDir = "",
  /** Declarations added to the shim, such as React Native's globals for its uninstalled packages. */
  extraShim = "",
): TscResult {
  // A monorepo package's program starts from its own files; every file stays readable for imports.
  const roots = Object.keys(files).filter((path) => isTsPath(path) && (!rootDir || path.startsWith(`${rootDir}/`)));
  const bytes = roots.reduce((n, path) => n + (files[path]?.length ?? 0), 0);
  if (roots.length > limits.files || bytes > limits.bytes) {
    return {
      ok: false,
      reason: `Project too large for the compiler ${limits.where ?? "in the browser"} (${roots.length} files).`,
    };
  }
  const libDir = "/__lib__/";
  const byPath = new Map<string, string>();
  for (const [path, text] of Object.entries(files)) byPath.set(`/${path}`, text);
  byPath.set(SHIM_PATH, SHIM + extraShim);
  for (const [name, text] of libs) byPath.set(`${libDir}${name}`, text);

  const outside = (name: string) => installed !== undefined && isInstalledPath(name);
  const read = (name: string) => byPath.get(name) ?? (outside(name) ? installed!.read(name) : undefined);
  const host: ts.CompilerHost = {
    getSourceFile(fileName, languageVersion) {
      const text = read(fileName);
      if (text === undefined) return undefined;
      const cached = cache.get(fileName);
      if (cached && cached.text === text) return cached.file;
      const file = ts.createSourceFile(fileName, text, languageVersion, true);
      // Library and installed package files are worth keeping: project files change between checks.
      if (fileName.startsWith(libDir) || outside(fileName)) cache.set(fileName, { text, file });
      return file;
    },
    getDefaultLibFileName: (opts) => `${libDir}${ts.getDefaultLibFileName(opts)}`,
    getDefaultLibLocation: () => libDir.slice(0, -1),
    writeFile: () => undefined,
    getCurrentDirectory: () => "/",
    getDirectories: (name) => (outside(name) ? installed!.folders(name) : []),
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: (name) => byPath.has(name) || (outside(name) && installed!.isFile(name)),
    readFile: read,
    directoryExists: (name) => (outside(name) ? installed!.isDirectory(name) : true),
    realpath: (name) => (outside(name) && installed!.realpath ? installed!.realpath(name) : name),
  };

  const program = ts.createProgram({
    rootNames: [...roots.map((path) => `/${path}`), SHIM_PATH],
    options,
    host,
  });
  const diagnostics: Record<string, TscDiagnostic[]> = {};
  for (const path of paths) {
    const file = program.getSourceFile(`/${path}`);
    if (!file) continue;
    const syntactic = program.getSyntacticDiagnostics(file);
    const found = [...syntactic, ...program.getSemanticDiagnostics(file)];
    const rows: TscDiagnostic[] = [];
    for (const diagnostic of found) {
      const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ");
      if (missingPackageTypes(diagnostic, message, path)) continue;
      const line = diagnostic.start === undefined ? 1 : file.getLineAndCharacterOfPosition(diagnostic.start).line + 1;
      const syntax = syntactic.includes(diagnostic as ts.DiagnosticWithLocation) ? { syntax: true as const } : {};
      rows.push({ line, code: diagnostic.code, message: message.slice(0, 300), ...syntax });
    }
    diagnostics[path] = rows;
  }
  return { ok: true, diagnostics, files: roots.length };
}

/**
 * One diagnostic as the check strip, the margin and the agent read it. "at
 * line N" lets the margin place it; the code and message are what tsc says.
 */
/** Each checked file's parse errors, as TypeScript's parser found them (none: it parses). */
export function parseErrorsOf(result: TscResult): Record<string, string[]> {
  if (!result.ok) return {};
  return Object.fromEntries(
    Object.entries(result.diagnostics).map(([path, rows]) => [path, parseErrorLines(rows.filter((row) => row.syntax))]),
  );
}

export function tscIssue(diagnostic: TscDiagnostic): string {
  return `TS${diagnostic.code} at line ${diagnostic.line}: ${diagnostic.message}`;
}
