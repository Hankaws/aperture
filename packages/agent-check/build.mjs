// Bundles Aperture Agent Check into one CommonJS file the GitHub Action and
// the published `aperture-agent-check` bin run with no install: dist/index.cjs,
// with the TypeScript compiler inside it and the compiler's library files
// beside it in dist/lib.
//
//   npm run build:agent-check
//
// CommonJS, not an ES module: the compiler reads __filename when it loads,
// which an ES module bundle does not have (the same reason the app's server
// build keeps TypeScript out of its bundle; see vite.config.ts).
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "rolldown";

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, "dist");
rmSync(dist, { recursive: true, force: true });

await build({
  input: join(here, "src/cli.ts"),
  platform: "node",
  output: { file: join(dist, "index.cjs"), format: "cjs" },
  logLevel: "warn",
});
const bundle = join(dist, "index.cjs");
const code = readFileSync(bundle, "utf8");
if (!code.startsWith("#!")) writeFileSync(bundle, `#!/usr/bin/env node\n${code}`);
chmodSync(bundle, 0o755);

const libDir = dirname(createRequire(import.meta.url).resolve("typescript/lib/lib.d.ts"));
mkdirSync(join(dist, "lib"));
let copied = 0;
for (const name of readdirSync(libDir)) {
  if (!/^lib\..*\.d\.ts$|^lib\.d\.ts$/.test(name)) continue;
  copyFileSync(join(libDir, name), join(dist, "lib", name));
  copied += 1;
}
console.log(
  `Built ${join("packages/agent-check/dist", "index.cjs")} with ${copied} library files.`,
);
