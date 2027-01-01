// Copies the compilers' files beside a bundle, for Agent Check's build and Aperture Bot's: the
// bundled TypeScript's library files into `lib/`, and TypeScript 6.0 (packages/agent-check/ts6)
// as one file in `ts6/` with its library files in `lib6/`, read only when a project is on
// TypeScript 6 or 7 (packages/agent-check/src/compiler.ts).
import { copyFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);

/** @param {string} libDir @param {string} into */
function copyLibs(libDir, into) {
  mkdirSync(into, { recursive: true });
  let copied = 0;
  for (const name of readdirSync(libDir)) {
    if (!/^lib\..*\.d\.ts$|^lib\.d\.ts$/.test(name)) continue;
    copyFileSync(join(libDir, name), join(into, name));
    copied += 1;
  }
  return copied;
}

/** Copies both compilers' files into `dist`; returns what it copied, for the build's log line.
 * @param {string} dist
 */
export function copyCompilers(dist) {
  const lib = dirname(require.resolve("typescript/lib/lib.d.ts"));
  const libs = copyLibs(lib, join(dist, "lib"));
  const sixLib = dirname(
    createRequire(require.resolve("aperture-typescript6")).resolve("typescript/lib/lib.d.ts"),
  );
  mkdirSync(join(dist, "ts6"), { recursive: true });
  // The compiler is CommonJS; the package that ships it is an ES module.
  copyFileSync(join(sixLib, "typescript.js"), join(dist, "ts6", "typescript.cjs"));
  const six = JSON.parse(readFileSync(join(sixLib, "..", "package.json"), "utf8")).version;
  return {
    libs,
    six,
    sixLibs: copyLibs(sixLib, join(dist, "lib6")),
    compilerSources: [
      { directory: dirname(lib), uses: ["lib"] },
      { directory: dirname(sixLib), uses: ["lib6", "ts6"] },
    ],
  };
}
