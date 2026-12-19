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
import { builtOutput, gitignoredImport } from "./made-files.ts";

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

/** The globals the shim declares, each on its own, so one the project's own types declare can be left out. */
const SHIM_GLOBALS: ReadonlyArray<[name: string, type: string]> = [
  ["describe", "any"],
  ["it", "any"],
  ["test", "any"],
  ["expect", "any"],
  ["vi", "any"],
  ["jest", "any"],
  ["beforeAll", "any"],
  ["afterAll", "any"],
  ["beforeEach", "any"],
  ["afterEach", "any"],
  ["__dirname", "string"],
  ["__filename", "string"],
  ["global", "any"],
];

/** The shim without the globals in `skip`. */
function shimWithout(skip: ReadonlySet<string>): string {
  return `declare module "*.css";
declare module "*.scss";
declare module "*.svg";
declare module "*.png";
declare module "*.jpg";
declare module "*.webp";
declare module "*.json";
declare namespace JSX {
  interface IntrinsicElements { [name: string]: any }
}
${SHIM_GLOBALS.filter(([name]) => !skip.has(name))
  .map(([name, type]) => `declare var ${name}: ${type};`)
  .join("\n")}
`;
}

/**
 * The asset imports a bundler handles, JSX elements without React's types,
 * a test runner's globals and Node's CommonJS ones are `any`. A script, not a module: in a module,
 * `declare module` would augment instead of declare. A global the project's own types declare
 * (`vi` from `vitest/globals`) is left to them: `checkProject` drops it, as the shim's `any` would
 * otherwise win, and `vi.fn<T>()` would be "untyped function calls may not accept type arguments".
 */
export const SHIM = shimWithout(new Set());

/**
 * The shim's globals that another file in the program also declares: at the top of a script
 * (`declare var describe` in @types/jest) or in a module's `declare global` (`const vi` in
 * vitest/globals). Read from the declarations, as a `const` and the shim's `var` stay two symbols.
 */
function shimGlobalsDeclaredElsewhere(ts: Ts, program: ts.Program, libDir: string): Set<string> {
  const wanted = new Set(SHIM_GLOBALS.map(([name]) => name));
  const taken = new Set<string>();
  const collect = (statements: readonly ts.Statement[]) => {
    for (const statement of statements) {
      if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          if (ts.isIdentifier(declaration.name) && wanted.has(declaration.name.text))
            taken.add(declaration.name.text);
        }
      } else if (
        (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
        statement.name &&
        wanted.has(statement.name.text)
      ) {
        taken.add(statement.name.text);
      } else if (
        ts.isModuleDeclaration(statement) &&
        ts.isIdentifier(statement.name) &&
        statement.name.text === "global" &&
        statement.body &&
        ts.isModuleBlock(statement.body)
      ) {
        collect(statement.body.statements);
      }
    }
  };
  for (const file of program.getSourceFiles()) {
    if (file.fileName === SHIM_PATH || file.fileName.startsWith(libDir)) continue;
    if (ts.isExternalModule(file)) {
      for (const statement of file.statements) {
        if (
          ts.isModuleDeclaration(statement) &&
          ts.isIdentifier(statement.name) &&
          statement.name.text === "global"
        )
          collect([statement]);
      }
    } else collect(file.statements);
  }
  return taken;
}

/**
 * React Native's globals, which its own types declare: added to the shim for a package that
 * declares `react-native` or `expo` but is not installed, so `__DEV__` is not "cannot find name"
 * there. Anywhere else it stays an error: a typo of a real name is worth catching.
 */
export const REACT_NATIVE_SHIM = `declare var __DEV__: boolean;
declare var ErrorUtils: any;
`;

/**
 * What Vite's own `vite/client` types say about `import.meta`, loosely: added to the shim for a
 * package that declares `vite` but is not installed, so `import.meta.env.BASE_URL` is not
 * "property 'env' does not exist on type 'ImportMeta'" there. Interfaces merge, so a project's
 * own `interface ImportMetaEnv { readonly VITE_API_URL: string }` still types its variables.
 */
export const VITE_SHIM = `interface ImportMetaEnv {
  [key: string]: any;
  BASE_URL: string;
  MODE: string;
  DEV: boolean;
  PROD: boolean;
  SSR: boolean;
}
interface ImportMeta {
  readonly hot?: any;
  readonly env: ImportMetaEnv;
  glob<M = any>(pattern: string | string[], options?: any): Record<string, any>;
}
`;

/** Whether a package.json's text declares any of these packages, as a dependency of any kind. */
export function declaresPackage(
  packageJson: string | undefined,
  names: readonly string[],
): boolean {
  if (!packageJson) return false;
  try {
    const manifest = JSON.parse(packageJson) as Partial<
      Record<"dependencies" | "devDependencies" | "peerDependencies", Record<string, unknown>>
    >;
    return (["dependencies", "devDependencies", "peerDependencies"] as const).some((field) =>
      names.some((name) => manifest[field]?.[name] !== undefined),
    );
  } catch {
    return false;
  }
}

/** Whether a package.json's text declares React Native (directly or through Expo). */
export function declaresReactNative(packageJson: string | undefined): boolean {
  return declaresPackage(packageJson, ["react-native", "expo"]);
}

/**
 * Errors that only say a package's types are missing: Node's globals, a test
 * runner's, a `NodeJS.` namespace. They would fail every Node project here,
 * and installing the package would make them go away.
 */
export function missingPackageTypes(
  diagnostic: ts.Diagnostic,
  text: string,
  from?: string,
): boolean {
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
  name === "/node_modules" ||
  name.startsWith("/node_modules/") ||
  name.endsWith("/node_modules") ||
  name.includes("/node_modules/");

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
  const dir = configPath.includes("/")
    ? `/${configPath.slice(0, configPath.lastIndexOf("/"))}`
    : "/";
  const raw = files[configPath];
  let json: Record<string, unknown> = DEFAULTS;
  let extended: ts.CompilerOptions | null = null;
  if (raw !== undefined) {
    const parsed = ts.parseConfigFileTextToJson(`/${configPath}`, raw);
    const config = parsed.config as
      { compilerOptions?: Record<string, unknown>; extends?: unknown } | undefined;
    const options = config?.compilerOptions;
    if (options && typeof options === "object") json = { ...DEFAULTS, ...options };
    if (config?.extends !== undefined) {
      extended = followExtends(
        ts,
        files,
        raw,
        typeof opts.installed === "object" ? opts.installed : undefined,
        configPath,
      );
    }
  }
  const options = extended
    ? { ...ts.convertCompilerOptionsFromJson(DEFAULTS, dir).options, ...extended }
    : ts.convertCompilerOptionsFromJson(json, dir).options;
  // `paths` with no `baseUrl` are relative to the tsconfig's own folder. tsc records that folder
  // when it reads the file; converting the options alone does not, and the compiler would fall
  // back to the root here, so a package's "@/*": ["./*"] would point at the repository's root.
  if (options.paths && options.baseUrl === undefined && options.pathsBasePath === undefined) {
    options.pathsBasePath = dir;
  }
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
export function libFilesFor(
  ts: Ts,
  options: ts.CompilerOptions,
  read: (name: string) => string | undefined,
): Map<string, string> {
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
  const roots = Object.keys(files).filter(
    (path) => isTsPath(path) && (!rootDir || path.startsWith(`${rootDir}/`)),
  );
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
  const read = (name: string) =>
    byPath.get(name) ?? (outside(name) ? installed!.read(name) : undefined);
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

  const rootNames = [...roots.map((path) => `/${path}`), SHIM_PATH];
  let program = ts.createProgram({ rootNames, options, host });
  // A global the project's own types declare is theirs: built again without the shim's `any` for it.
  const taken = shimGlobalsDeclaredElsewhere(ts, program, libDir);
  if (taken.size > 0) {
    byPath.set(SHIM_PATH, shimWithout(taken) + extraShim);
    program = ts.createProgram({ rootNames, options, host, oldProgram: program });
  }
  const diagnostics: Record<string, TscDiagnostic[]> = {};
  // Read once for the project: a value from one can reach a file through another (`prisma` from db.ts).
  const ungenerated = installed
    ? ungeneratedPackages(
        ts,
        program,
        roots.map((path) => `/${path}`),
        options,
        host,
      )
    : new Set<string>();
  const unbuiltByFile = unbuiltImports(ts, program, roots, options, host, files);
  const isUnbuilt = (fileName: string, spec: string) =>
    unbuiltByFile.get(fileName)?.has(spec) ?? false;
  const unbuiltWhy = (spec: string) => {
    for (const imports of unbuiltByFile.values()) if (imports.has(spec)) return imports.get(spec)!;
    return null;
  };
  for (const path of paths) {
    const file = program.getSourceFile(`/${path}`);
    if (!file) continue;
    const syntactic = program.getSyntacticDiagnostics(file);
    const found = [...syntactic, ...program.getSemanticDiagnostics(file)];
    const rows: TscDiagnostic[] = [];
    const missing = missingPackages(ts, found);
    const unbuilt = unbuiltByFile.get(`/${path}`) ?? new Map<string, string>();
    const untyped = new Set([...missing, ...ungenerated]);
    for (const diagnostic of found) {
      const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ");
      if (missingPackageTypes(diagnostic, message, path)) continue;
      const line =
        diagnostic.start === undefined
          ? 1
          : file.getLineAndCharacterOfPosition(diagnostic.start).line + 1;
      const syntax = syntactic.includes(diagnostic as ts.DiagnosticWithLocation)
        ? { syntax: true as const }
        : {};
      const named = noExportOf(message);
      const unfound = cannotFind(diagnostic.code, message);
      const through =
        named !== null && ungenerated.has(named)
          ? named
          : unfound !== null && unbuilt.has(unfound)
            ? unfound
            : (untyped.size > 0 || unbuiltByFile.size > 0) &&
                isAboutUntyped(diagnostic.code, message) &&
                diagnostic.start !== undefined
              ? untypedSource(
                  ts,
                  program.getTypeChecker(),
                  file,
                  diagnostic.start,
                  untyped,
                  isUnbuilt,
                )
              : null;
      const why =
        through && !untyped.has(through) ? (unbuilt.get(through) ?? unbuiltWhy(through)) : null;
      const note = !through
        ? ""
        : why
          ? unbuiltNote(through, why)
          : ungenerated.has(through)
            ? ungeneratedNote(through)
            : isPathAlias(through, options.paths)
              ? aliasNote(through)
              : untypedNote(through);
      rows.push({ line, code: diagnostic.code, message: message.slice(0, 300) + note, ...syntax });
    }
    diagnostics[path] = rows;
  }
  return { ok: true, diagnostics, files: roots.length };
}

/**
 * The packages a file imports that are not there to read (a missing module, or one with no types):
 * tsc's errors for them are dropped, and every value they give is `any`.
 */
function missingPackages(ts: Ts, found: readonly ts.Diagnostic[]): Set<string> {
  const names = new Set<string>();
  for (const diagnostic of found) {
    if (![2307, 2792, 7016].includes(diagnostic.code)) continue;
    const name = /module '([^']+)'/.exec(
      ts.flattenDiagnosticMessageText(diagnostic.messageText, " "),
    )?.[1];
    if (name && !name.startsWith(".") && !name.startsWith("/")) names.add(name);
  }
  return names;
}

/**
 * Installed packages whose types re-export code a generate step makes, and that step has not run:
 * `@prisma/client` is `export * from '.prisma/client/default'` until `prisma generate` writes it.
 * Every name the file imports from one is missing, and every value from it is `any`.
 */
function ungeneratedPackages(
  ts: Ts,
  program: ts.Program,
  fileNames: string[],
  options: ts.CompilerOptions,
  host: ts.CompilerHost,
): Set<string> {
  // Each package name once, resolved from the first file that imports it.
  const firstImporter = new Map<string, string>();
  for (const fileName of fileNames) {
    const file = program.getSourceFile(fileName);
    for (const statement of file?.statements ?? []) {
      if (!(ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement))) continue;
      const spec = statement.moduleSpecifier;
      if (
        !spec ||
        !ts.isStringLiteral(spec) ||
        spec.text.startsWith(".") ||
        spec.text.startsWith("/")
      )
        continue;
      if (!firstImporter.has(spec.text)) firstImporter.set(spec.text, fileName);
    }
  }
  const names = new Set<string>();
  for (const [spec, from] of firstImporter) {
    const resolved = ts.resolveModuleName(spec, from, options, host).resolvedModule;
    const types = resolved?.isExternalLibraryImport
      ? program.getSourceFile(resolved.resolvedFileName)
      : undefined;
    if (!types) continue;
    const reexportsNothing = types.statements.some(
      (inner) =>
        ts.isExportDeclaration(inner) &&
        !inner.exportClause &&
        inner.moduleSpecifier !== undefined &&
        ts.isStringLiteral(inner.moduleSpecifier) &&
        !ts.resolveModuleName(inner.moduleSpecifier.text, types.fileName, options, host)
          .resolvedModule,
    );
    if (reexportsNothing) names.add(spec);
  }
  return names;
}

/** The module a "cannot find module" error names, or null for any other error. */
function cannotFind(code: number, message: string): string | null {
  return code === 2307 || code === 2792 ? (/module '([^']+)'/.exec(message)?.[1] ?? null) : null;
}

/**
 * For each project file, the files it imports that are not there and that a build or a setup step
 * makes: what a `.gitignore` leaves out (Prisma 7's `src/generated/prisma`), or what is in a build's
 * or a code generator's output folder. Imports does not count them red (module-graph), so Types does
 * not either: each is a look, with why, and so is every value taken from one, in any file
 * (`prisma`, made in db.ts from the generated client). Keyed by file name, then the import as written.
 */
function unbuiltImports(
  ts: Ts,
  program: ts.Program,
  roots: string[],
  options: ts.CompilerOptions,
  host: ts.CompilerHost,
  files: Record<string, string>,
): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  for (const path of roots) {
    const file = program.getSourceFile(`/${path}`);
    if (!file) continue;
    const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    for (const statement of file.statements) {
      if (!(ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement))) continue;
      const spec = statement.moduleSpecifier;
      if (
        !spec ||
        !ts.isStringLiteral(spec) ||
        !spec.text.startsWith(".") ||
        climbsOut(path, spec.text)
      )
        continue;
      if (ts.resolveModuleName(spec.text, file.fileName, options, host).resolvedModule) continue;
      const parts: string[] = [];
      for (const part of `${dir}/${spec.text}`.split("/")) {
        if (part === "" || part === ".") continue;
        if (part === "..") parts.pop();
        else parts.push(part);
      }
      const target = parts.join("/");
      const entry = gitignoredImport(target, files);
      const why = entry
        ? `.gitignore leaves out "${entry}"`
        : builtOutput(target)
          ? "it is in a folder a build or a code generator makes"
          : null;
      if (!why) continue;
      if (!out.has(file.fileName)) out.set(file.fileName, new Map());
      out.get(file.fileName)!.set(spec.text, why);
    }
  }
  return out;
}

/** Added to an error from such a file; `isUntypedIssue` (checks.ts) reads it. */
function unbuiltNote(spec: string, why: string): string {
  return ` (through "${spec}", which a build or a setup step makes: ${why})`;
}

/** The module a "has no exported member" error names, or null for any other error. */
function noExportOf(message: string): string | null {
  return /^Module '"([^"]+)"' has no exported member/.exec(message)?.[1] ?? null;
}

/**
 * An error about a value with no type to give: typed `unknown` (what TypeScript makes of an `any`
 * from an untyped package in places), or a callback's parameter left an implicit `any` because the
 * function it is handed to is untyped.
 */
function isAboutUntyped(code: number, message: string): boolean {
  return (
    code === 18046 ||
    code === 2571 ||
    code === 7006 ||
    code === 7031 ||
    /\btype 'unknown'/i.test(message)
  );
}

/** Added to such an error's message; `isUntypedIssue` (checks.ts) reads it. */
function untypedNote(name: string): string {
  return ` (through "${name}", which is not installed)`;
}

/** Added to an error from a tsconfig path alias that does not resolve to a file; `isUntypedIssue` reads it too. */
function aliasNote(name: string): string {
  return ` (through "${name}", a path alias in the tsconfig that does not resolve to a file here)`;
}

/** Whether `spec` is one of the tsconfig's `paths`: `"@/*"` matches "@/lib/x", `"~env"` only itself. */
export function isPathAlias(spec: string, paths: ts.MapLike<string[]> | undefined): boolean {
  for (const key of Object.keys(paths ?? {})) {
    const star = key.indexOf("*");
    if (
      star < 0
        ? spec === key
        : spec.length >= key.length - 1 &&
          spec.startsWith(key.slice(0, star)) &&
          spec.endsWith(key.slice(star + 1))
    )
      return true;
  }
  return false;
}

/** Added to an error from a package whose generated types are not there; `isUntypedIssue` reads it too. */
function ungeneratedNote(name: string): string {
  const step =
    name === "@prisma/client" || name.startsWith("@prisma/client/")
      ? 'run "prisma generate"'
      : "run its generate step";
  return ` (through "${name}", whose generated types are not there: ${step} before the check)`;
}

/**
 * The package not installed that the statement at `start` takes a value from: a name imported from
 * it, or a variable whose initializer uses one (`const [n] = useState(...)` with "react" missing).
 * TypeScript types `Object.values(anyValue)` as `unknown[]`, so code that is right with the
 * package's types is red without them. Null when nothing in the statement comes from such a
 * package, so `catch (e) { e.message }` stays an error.
 */
function untypedSource(
  ts: Ts,
  checker: ts.TypeChecker,
  file: ts.SourceFile,
  start: number,
  missing: Set<string>,
  /** Whether an import, as written in a file, is of a missing file a build makes. */
  unbuilt: (fileName: string, spec: string) => boolean = () => false,
): string | null {
  let node: ts.Node = file;
  for (;;) {
    const next: ts.Node | undefined = ts.forEachChild(node, (child) =>
      child.getStart(file) <= start && start < child.getEnd() ? child : undefined,
    );
    if (!next) break;
    node = next;
  }
  while (
    node.parent &&
    !ts.isBlock(node.parent) &&
    !ts.isSourceFile(node.parent) &&
    !ts.isModuleBlock(node.parent) &&
    !ts.isCaseClause(node.parent) &&
    !ts.isDefaultClause(node.parent)
  )
    node = node.parent;
  const seen = new Set<ts.Node>();
  const from = (id: ts.Identifier, depth: number): string | null => {
    const symbol = checker.getSymbolAtLocation(id);
    const declarations = [...(symbol?.declarations ?? [])];
    // A name imported from a project file: where that file declares it (`prisma`, made by
    // `new PrismaClient()` in db.server.ts).
    if (symbol && symbol.flags & ts.SymbolFlags.Alias && depth < 3) {
      const target = checker.getAliasedSymbol(symbol);
      if (target !== symbol) declarations.push(...(target.declarations ?? []));
    }
    for (const declaration of declarations) {
      // A callback's parameter takes its type from the function the callback is handed to:
      // `setFled((current) => …)` with `setFled` from an untyped `useState`.
      if (ts.isParameter(declaration) && depth < 3) {
        const fn = declaration.parent;
        const call = fn.parent;
        if (
          (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) &&
          call &&
          ts.isCallExpression(call) &&
          !seen.has(call)
        ) {
          seen.add(call);
          const found = visit(call.expression, depth + 1);
          if (found) return found;
        }
        continue;
      }
      let at: ts.Node | undefined = declaration;
      while (
        at &&
        !ts.isImportDeclaration(at) &&
        !ts.isVariableDeclaration(at) &&
        !ts.isStatement(at)
      )
        at = at.parent;
      if (at && ts.isImportDeclaration(at) && ts.isStringLiteral(at.moduleSpecifier)) {
        const name = at.moduleSpecifier.text;
        if (missing.has(name) || unbuilt(at.getSourceFile().fileName, name)) return name;
        // A deep import of one: "react-native/Libraries/…".
        for (const pkg of missing) if (name.startsWith(`${pkg}/`)) return pkg;
      } else if (at && ts.isVariableDeclaration(at) && depth < 3) {
        // Its type, written (`let prisma: PrismaClient`), or what it is made from.
        for (const part of [at.type, at.initializer]) {
          if (!part || seen.has(part)) continue;
          seen.add(part);
          const found = visit(part, depth + 1);
          if (found) return found;
        }
      }
    }
    return null;
  };
  const visit = (current: ts.Node, depth: number): string | null =>
    (ts.isIdentifier(current) ? from(current, depth) : null) ??
    ts.forEachChild(current, (child) => visit(child, depth) ?? undefined) ??
    null;
  return visit(node, 0);
}

/**
 * One diagnostic as the check strip, the margin and the agent read it. "at
 * line N" lets the margin place it; the code and message are what tsc says.
 */
/** Each checked file's parse errors, as TypeScript's parser found them (none: it parses). */
export function parseErrorsOf(result: TscResult): Record<string, string[]> {
  if (!result.ok) return {};
  return Object.fromEntries(
    Object.entries(result.diagnostics).map(([path, rows]) => [
      path,
      parseErrorLines(rows.filter((row) => row.syntax)),
    ]),
  );
}

export function tscIssue(diagnostic: TscDiagnostic): string {
  return `TS${diagnostic.code} at line ${diagnostic.line}: ${diagnostic.message}`;
}
