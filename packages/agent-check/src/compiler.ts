/**
 * Which TypeScript compiler checks a project's types. Agent Check bundles two: 5.9, and 6.0 for a
 * project on TypeScript 6 or 7. TypeScript 7 is the native compiler, with no JavaScript API to
 * bundle; 6.0 is the release made to bridge to it, with 7.0's defaults and libraries, so it is the
 * nearest a bundled check can come. A project on 6 checked with 5.9 went red on what 6 allows
 * (the DOM library's iterable `NodeListOf`), and one on 5 checked with 6 would go red on options 6
 * deprecated: so the project's own version decides.
 *
 * In the action and the npm package, 6.0 sits beside the bundle (`ts6/typescript.cjs` and its
 * libraries in `lib6/`) and is only read when a project needs it. From source it is the local
 * `aperture-typescript6` package (packages/agent-check/ts6), which installs it out of the root so
 * the repository's own `tsc` stays 5.9.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

export type Ts = typeof ts;

export type Compiler = {
  ts: Ts;
  readLib: (name: string) => string | undefined;
  /** The compiler's version, e.g. "6.0.3". */
  version: string;
};

function hereDir(): string {
  if (typeof __dirname === "string") return __dirname;
  return dirname(fileURLToPath(import.meta.url));
}

function load(): NodeJS.Require {
  return typeof require === "function" ? require : createRequire(import.meta.url);
}

/** A reader for library files: beside the bundle in `besideBundle`, from `sourceDir()` otherwise. */
export function libReaderFrom(
  besideBundle: string,
  sourceDir: () => string,
): (name: string) => string | undefined {
  const bundled = join(hereDir(), besideBundle);
  const dir = existsSync(join(bundled, "lib.d.ts")) ? bundled : sourceDir();
  const texts = new Map<string, string | undefined>();
  return (name) => {
    if (!texts.has(name)) {
      try {
        texts.set(name, readFileSync(join(dir, name), "utf8"));
      } catch {
        texts.set(name, undefined);
      }
    }
    return texts.get(name);
  };
}

/** The first number in a version or range ("^6.0.3" → 6, ">=5.4 <7" → 5); "latest" and "*" are today's 7. */
export function majorOf(range: string): number | null {
  const trimmed = range.trim();
  if (/^(latest|next|beta|rc|\*|x)$/i.test(trimmed)) return 7;
  if (/^(workspace|catalog|file|link|portal|git|github|https?):/i.test(trimmed)) return null;
  const match = /(\d+)/.exec(trimmed.replace(/^npm:typescript@/, ""));
  return match ? Number(match[1]) : null;
}

type Manifest = Partial<
  Record<"dependencies" | "devDependencies" | "peerDependencies", Record<string, unknown>>
>;

/** The TypeScript a package.json asks for, as a major version, or null when it names none. */
export function declaredMajor(packageJson: string | undefined): number | null {
  if (!packageJson) return null;
  let manifest: Manifest;
  try {
    manifest = JSON.parse(packageJson) as Manifest;
  } catch {
    return null;
  }
  for (const field of ["devDependencies", "dependencies", "peerDependencies"] as const) {
    const range = manifest[field]?.typescript;
    if (typeof range === "string") return majorOf(range);
  }
  return null;
}

/**
 * The TypeScript major the project uses: the one installed at its root, else the highest any of
 * its package.json files asks for, else null (it says nothing, and 5.9 checks it as before).
 */
export function projectTypeScriptMajor(cwd: string, files: Record<string, string>): number | null {
  try {
    const installed = JSON.parse(
      readFileSync(join(cwd, "node_modules", "typescript", "package.json"), "utf8"),
    ) as { version?: unknown };
    if (typeof installed.version === "string") {
      const major = majorOf(installed.version);
      if (major !== null) return major;
    }
  } catch {
    // Not installed at the root: what the package.json files ask for decides.
  }
  let highest: number | null = null;
  for (const [path, text] of Object.entries(files)) {
    if (path !== "package.json" && !path.endsWith("/package.json")) continue;
    if (path.split("/").includes("node_modules")) continue;
    const major = declaredMajor(text);
    if (major !== null && (highest === null || major > highest)) highest = major;
  }
  return highest;
}

/**
 * `projectTypeScriptMajor` for a checkout on disk, when its files are not already read (Aperture
 * Bot's agent loop): the package.json files in its first few folders, outside node_modules.
 */
export function projectTypeScriptMajorAt(cwd: string, maxDepth = 4): number | null {
  const files: Record<string, string> = {};
  let read = 0;
  const walk = (dir: string, rel: string, depth: number) => {
    let entries: import("node:fs").Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (read >= 200) return;
      if (entry.isFile() && entry.name === "package.json") {
        try {
          files[rel ? `${rel}/package.json` : "package.json"] = readFileSync(
            join(dir, entry.name),
            "utf8",
          );
          read += 1;
        } catch {
          // Unreadable: it says nothing.
        }
      } else if (
        entry.isDirectory() &&
        depth < maxDepth &&
        entry.name !== "node_modules" &&
        !entry.name.startsWith(".")
      ) {
        walk(join(dir, entry.name), rel ? `${rel}/${entry.name}` : entry.name, depth + 1);
      }
    }
  };
  walk(cwd, "", 0);
  return projectTypeScriptMajor(cwd, files);
}

export const bundledCompiler: () => Compiler = (() => {
  let compiler: Compiler | null = null;
  return () =>
    (compiler ??= {
      ts,
      readLib: libReaderFrom("lib", () => dirname(load().resolve("typescript/lib/lib.d.ts"))),
      version: ts.version,
    });
})();

let six: Compiler | null | undefined;

/** The local package that carries TypeScript 6.0 from source. */
const SIX = "aperture-typescript6";

/** TypeScript 6.0's library folder, from source. */
export function sixLibDir(): string {
  const inside = createRequire(load().resolve(SIX));
  return dirname(inside.resolve("typescript/lib/lib.d.ts"));
}

/** Resolves the compiler APIs from CommonJS modules and their default-export wrappers. */
export class CompilerModules {
  static resolve(module: unknown): Ts | null {
    let current = module;
    const seen = new Set<unknown>();
    while (
      current !== null &&
      (typeof current === "object" || typeof current === "function") &&
      !seen.has(current)
    ) {
      seen.add(current);
      const candidate = current as Record<string, unknown>;
      if (
        typeof candidate.version === "string" &&
        typeof candidate.parseConfigFileTextToJson === "function" &&
        typeof candidate.createProgram === "function" &&
        typeof candidate.createSourceFile === "function"
      ) {
        return current as unknown as Ts;
      }
      current = candidate.default;
    }
    return null;
  }
}

/** TypeScript 6.0, or null when this build does not carry it. */
export function typescriptSix(): Compiler | null {
  if (six !== undefined) return six;
  try {
    // .cjs stays CommonJS even inside a package with "type": "module".
    const local = join(hereDir(), "ts6", "typescript.cjs");
    const ts6 = CompilerModules.resolve(load()(existsSync(local) ? local : SIX));
    six = ts6 ? { ts: ts6, readLib: libReaderFrom("lib6", sixLibDir), version: ts6.version } : null;
  } catch {
    six = null;
  }
  return six;
}

/** The compiler for a project on TypeScript `major`: 6.0 from 6 up, else the bundled 5.9. */
export function compilerFor(major: number | null): Compiler {
  return (major !== null && major >= 6 && typescriptSix()) || bundledCompiler();
}

/** The compiler for the checkout at `cwd`, read from disk; the bundled 5.9 without one. */
export function compilerAt(cwd: string | undefined): Compiler {
  return cwd ? compilerFor(projectTypeScriptMajorAt(cwd)) : bundledCompiler();
}
