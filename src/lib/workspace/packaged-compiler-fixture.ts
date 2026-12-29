import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "rolldown";
import { copyCompilers } from "../../../packages/agent-check/copy-compilers.mjs";
import type { Compiler } from "../../../packages/agent-check/src/compiler.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));

/** Loads Agent Check's compiler the way an installed package with "type": "module" does. */
export class PackagedCompilerFixture {
  static async run(
    check: (compilerFor: (major: number | null) => Compiler) => void,
  ): Promise<void> {
    const dir = mkdtempSync(join(tmpdir(), "packaged-compiler-"));
    try {
      const dist = join(dir, "dist");
      mkdirSync(dist);
      writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
      const modules = join(dir, "node_modules");
      mkdirSync(modules);
      const require = createRequire(import.meta.url);
      // Only TypeScript 5: a missing packaged compiler must not fall back to the source checkout.
      symlinkSync(
        dirname(dirname(require.resolve("typescript/lib/lib.d.ts"))),
        join(modules, "typescript"),
        "dir",
      );
      const bundle = join(dist, "compiler.cjs");
      await build({
        input: join(root, "packages/agent-check/src/compiler.ts"),
        platform: "node",
        external: ["typescript"],
        output: { file: bundle, format: "cjs" },
        logLevel: "silent",
      });
      copyCompilers(dist);
      const loaded = createRequire(bundle)(
        bundle,
      ) as typeof import("../../../packages/agent-check/src/compiler.ts");
      check(loaded.compilerFor);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
