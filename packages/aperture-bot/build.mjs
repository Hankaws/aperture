// Bundles Aperture Bot as CommonJS: dist/index.cjs (the command line) and
// dist/action.cjs (the GitHub Action), sharing one chunk with the agent loop,
// Aperture Agent Check and the TypeScript compiler, and the compiler's library
// files beside them in dist/lib; TypeScript 6.0 too, in dist/ts6 and dist/lib6,
// for projects on TypeScript 6 or 7, as in Agent Check.
//
//   npm run build:aperture-bot
//
// CommonJS for the same reason as Agent Check's bundle (see its build.mjs).
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "rolldown";
import { copyCompilers } from "../agent-check/copy-compilers.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, "dist");
rmSync(dist, { recursive: true, force: true });

await build({
  input: { index: join(here, "src/cli.ts"), action: join(here, "src/action-entry.ts") },
  platform: "node",
  // The agent loop uses the app's `@/` paths, which the root tsconfig maps.
  cwd: join(here, "../.."),
  output: {
    dir: dist,
    format: "cjs",
    entryFileNames: "[name].cjs",
    chunkFileNames: "[name]-[hash].cjs",
  },
  logLevel: "warn",
});

const { libs, six, sixLibs } = copyCompilers(dist);
console.log(
  `Built packages/aperture-bot/dist/index.cjs and action.cjs with ${libs} library files, and TypeScript ${six} with ${sixLibs}.`,
);
