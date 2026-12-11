/**
 * The two actions built from this repository, and the Aperture files each bundle is made of.
 * Shared by `release-verify.ts` (is what is published built from the live release?) and
 * `release-publish.ts` (does this release need a new build?).
 */
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

export const APERTURE = "Hankaws/aperture";

export const ACTIONS = [
  {
    name: "Aperture Agent Check",
    repo: "Hankaws/aperture-agent-check",
    entries: ["packages/agent-check/src/cli.ts"],
  },
  {
    name: "Aperture Bot",
    repo: "Hankaws/aperture-bot",
    entries: ["packages/aperture-bot/src/cli.ts", "packages/aperture-bot/src/action-entry.ts"],
  },
] as const;

export const root = fileURLToPath(new URL("..", import.meta.url));

/**
 * The Aperture files a bundle is made of, relative to the repository, as the checkout at `base`
 * (ending in "/") has them. It needs no node_modules: only Aperture's own files are counted.
 */
export async function bundleInputs(entries: readonly string[], base = root): Promise<Set<string>> {
  const bundle = await rolldown({
    input: entries.map((e) => `${base}${e}`),
    platform: "node",
    logLevel: "silent",
  });
  const out = await bundle.generate({ format: "cjs" });
  await bundle.close();
  const ids = out.output.flatMap((c) => (c.type === "chunk" ? c.moduleIds : []));
  return new Set(
    ids
      .filter((id) => id.startsWith(base) && !id.includes("/node_modules/"))
      .map((id) => id.slice(base.length)),
  );
}
