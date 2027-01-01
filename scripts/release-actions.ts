/**
 * The two actions built from this repository, and the Aperture files each bundle is made of.
 * Shared by `release-verify.ts` (is what is published built from the live release?) and
 * `release-publish.ts` (does this release need a new build?).
 */
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { join } from "node:path";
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

/** Inputs copied or consumed by an Action build are not necessarily in its
 * module graph. Include them even for detached historical releases where a
 * path has not yet been added. A notice-only edit must not skip a rebuild. */
export function actionPackagingInputs(entries: readonly string[], base = root): Set<string> {
  const files = new Set([
    "LICENSE",
    "THIRD_PARTY_NOTICES.md",
    "package.json",
    "package-lock.json",
    "tsconfig.json",
    "packages/agent-check/copy-compilers.mjs",
    "packages/agent-check/bundle-licenses.mjs",
    "packages/agent-check/bundle-license-policy.json",
    "packages/agent-check/ts6/index.cjs",
    "packages/agent-check/ts6/package.json",
  ]);
  if (entries.some((path) => path.startsWith("packages/agent-check/"))) {
    for (const path of [
      "build.mjs",
      "LICENSE",
      "package.json",
      "action/action.yml",
      "action/README.md",
    ])
      files.add(`packages/agent-check/${path}`);
  }
  if (entries.some((path) => path.startsWith("packages/aperture-bot/"))) {
    for (const path of ["build.mjs", "action/action.yml", "action/README.md", "smoke.mjs"])
      files.add(`packages/aperture-bot/${path}`);
  }
  // Read the release's own policy rather than assuming the current checkout's
  // supplement list. A referenced path remains an input even if deleted.
  let text: string;
  try {
    text = readFileSync(join(base, "packages/agent-check/bundle-license-policy.json"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return files;
    throw error;
  }
  const policy = JSON.parse(text) as {
    schema?: number;
    packages?: Record<string, { supplements?: Array<{ source: string }> }>;
  };
  if (policy.schema !== 1 || !policy.packages) throw new Error("Invalid Action license policy.");
  for (const rule of Object.values(policy.packages)) {
    for (const notice of rule.supplements ?? []) {
      const path = notice.source;
      if (
        typeof path !== "string" ||
        !path.startsWith("packages/agent-check/third-party/") ||
        path.includes("\\") ||
        path.includes(":") ||
        path.split("/").some((part) => !part || part === "." || part === "..")
      )
        throw new Error("Invalid Action supplemental notice path.");
      files.add(path);
    }
  }
  return files;
}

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
  return new Set([
    ...actionPackagingInputs(entries, base),
    ...ids
      .filter((id) => id.startsWith(base) && !id.includes("/node_modules/"))
      .map((id) => id.slice(base.length)),
  ]);
}
