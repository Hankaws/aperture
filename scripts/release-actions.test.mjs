import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ACTIONS, actionPackagingInputs } from "./release-actions.ts";
import { staleFilesSince } from "../src/lib/release-publish.ts";

test("notice-only and packaging changes are Action inputs even in detached old trees", async () => {
  const base = mkdtempSync(join(tmpdir(), "action-packaging-inputs-"));
  try {
    const shared = [
      "LICENSE",
      "THIRD_PARTY_NOTICES.md",
      "package-lock.json",
      "packages/agent-check/bundle-licenses.mjs",
      "packages/agent-check/copy-compilers.mjs",
      "packages/agent-check/bundle-license-policy.json",
    ];
    for (const spec of ACTIONS) {
      const inputs = actionPackagingInputs(spec.entries, base);
      for (const path of shared) assert(inputs.has(path));
      const stale = await staleFilesSince(
        {
          status: "ahead",
          files: [{ filename: "THIRD_PARTY_NOTICES.md" }, { filename: "unrelated.txt" }],
        },
        async () => inputs,
      );
      assert.deepEqual(stale.files, ["THIRD_PARTY_NOTICES.md"]);
    }
    const policy = join(base, "packages/agent-check/bundle-license-policy.json");
    mkdirSync(join(base, "packages/agent-check"), { recursive: true });
    const missing = "packages/agent-check/third-party/new/LICENSE";
    writeFileSync(
      policy,
      JSON.stringify({ schema: 1, packages: { "dep@1": { supplements: [{ source: missing }] } } }),
    );
    assert(
      actionPackagingInputs(ACTIONS[0].entries, base).has(missing),
      "even a deleted referenced notice is an input",
    );
    assert(actionPackagingInputs(ACTIONS[1].entries, base).has("packages/aperture-bot/smoke.mjs"));
    assert(!actionPackagingInputs(ACTIONS[0].entries, base).has("packages/aperture-bot/build.mjs"));
    writeFileSync(
      policy,
      JSON.stringify({
        schema: 1,
        packages: { "dep@1": { supplements: [{ source: "../escape" }] } },
      }),
    );
    assert.throws(
      () => actionPackagingInputs(ACTIONS[0].entries, base),
      /Invalid Action supplemental notice path/,
    );
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
