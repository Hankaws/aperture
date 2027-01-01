// Bundles Aperture Agent Check into one CommonJS file the GitHub Action and
// the published `aperture-agent-check` bin run with no install: dist/index.cjs,
// with the TypeScript compiler inside it and the compiler's library files
// beside it in dist/lib. TypeScript 6.0 sits beside it too (dist/ts6 and
// dist/lib6), for projects on TypeScript 6 or 7.
//
//   npm run build:agent-check
//
// CommonJS, not an ES module: the compiler reads __filename when it loads,
// which an ES module bundle does not have (the same reason the app's server
// build keeps TypeScript out of its bundle; see vite.config.ts).
import { chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "rolldown";
import { copyCompilers } from "./copy-compilers.mjs";
import { verifyBundleLicenses, writeBundleLicenses } from "./bundle-licenses.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, "dist");
rmSync(dist, { recursive: true, force: true });

try {
  const built = await build({
    input: join(here, "src/cli.ts"),
    platform: "node",
    output: { file: join(dist, "index.cjs"), format: "cjs" },
    logLevel: "warn",
  });
  const bundle = join(dist, "index.cjs");
  const code = readFileSync(bundle, "utf8");
  if (!code.startsWith("#!")) writeFileSync(bundle, `#!/usr/bin/env node\n${code}`);
  chmodSync(bundle, 0o755);

  const { libs, six, sixLibs, compilerSources } = copyCompilers(dist);
  const notices = writeBundleLicenses({
    root: join(here, "../.."),
    dist,
    output: built.output,
    compilers: compilerSources,
    runtimeFile: fileURLToPath(import.meta.resolve("rolldown")),
  });
  verifyBundleLicenses({
    root: join(here, "../.."),
    dist,
    kind: "agent-check",
    expectedManifest: notices,
  });
  console.log(
    `Retained notices for ${notices.packages.length} shipped package/runtime identities.`,
  );
  console.log(
    `Built ${join("packages/agent-check/dist", "index.cjs")} with ${libs} library files, and TypeScript ${six} with ${sixLibs}.`,
  );
} catch (error) {
  // A failed notice inventory must not leave an apparently shippable partial dist.
  rmSync(dist, { recursive: true, force: true });
  throw error;
}
