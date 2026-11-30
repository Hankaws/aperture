import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function source(rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

/** Static `import … from "module"` only; later `import("module")` is allowed. */
function staticImports(code: string): string[] {
  return [...code.matchAll(/^\s*import\s+(?:type\s+)?[\s\S]*?from\s+["']([^"']+)["']/gm)].map(
    (m) => m[1],
  );
}

test("the root shell does not statically import bot chrome or the zod preview bridge", () => {
  const imports = staticImports(source("src/routes/__root.tsx"));
  assert.ok(!imports.some((s) => s.includes("bot-bubbles") || s.includes("/summon")));
  assert.ok(!imports.some((s) => s.includes("site-bot-chrome")));
  assert.ok(!imports.some((s) => s.endsWith("preview-host-bridge") && !s.includes("components/")));
  assert.ok(
    source("src/routes/__root.tsx").includes('import("@/components/bot/site-bot-chrome")'),
    "bot chrome should load through a dynamic import",
  );
});

test("the preview bridge component loads zod only when the page is framed", () => {
  const file = "src/components/preview-host-bridge.tsx";
  const imports = staticImports(source(file));
  assert.ok(!imports.includes("zod"));
  assert.ok(!imports.some((s) => s.includes("lib/preview-host-bridge")));
  assert.ok(source(file).includes('import("@/lib/preview-host-bridge")'));
  assert.ok(imports.some((s) => s.includes("preview-embedder-origin")));
});
