/** Verify actual built distributions and their recursive Action staging copies.
 * Source repo only; does not contact or publish either external Action. Run the
 * two build commands first. The npm pack smoke separately verifies installation. */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyBundleLicenses } from "../packages/agent-check/bundle-licenses.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const stage = mkdtempSync(join(tmpdir(), "aperture-license-actions-"));
try {
  for (const kind of ["agent-check", "aperture-bot"]) {
    const from = join(root, "packages", kind);
    const shipped = join(stage, kind);
    const manifest = verifyBundleLicenses({ root, dist: join(from, "dist"), kind });
    mkdirSync(shipped);
    // Match both external build workflows' recursive distribution staging.
    cpSync(join(from, "dist"), join(shipped, "dist"), { recursive: true });
    for (const file of ["action.yml", "README.md"])
      cpSync(join(from, "action", file), join(shipped, file));
    if (kind === "aperture-bot") cpSync(join(from, "smoke.mjs"), join(shipped, "smoke.mjs"));
    verifyBundleLicenses({ root, dist: join(shipped, "dist"), kind });
    if (
      !readFileSync(join(from, "dist/licenses/manifest.json")).equals(
        readFileSync(join(shipped, "dist/licenses/manifest.json")),
      )
    )
      throw new Error("Staged manifest differs.");
    console.log(
      `${kind}: ${manifest.packages.length} identities, ${manifest.packages.reduce((count, row) => count + row.notices.length, 0)} dependency notices and both project files verified in built + staged dist.`,
    );
  }
} finally {
  rmSync(stage, { recursive: true, force: true });
}
