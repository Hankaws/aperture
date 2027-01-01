import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

// Check the complete tree of each selected revision, including old catch-up
// releases. Never load modules or execute a script from the inspected tree.
export function assertCommunityRelease(target: string, cwd = root) {
  if (!/^[0-9a-f]{40}$/.test(target)) throw new Error("Expected a full release commit ID");
  const run = (args: string[]) =>
    spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  const tree = run(["ls-tree", "-rz", "--name-only", target]);
  if (tree.status !== 0) throw new Error("Cannot inspect release tree");
  const paths = tree.stdout.split("\0");
  const forbidden =
    /^(?:(?:cloud|commercial|enterprise|overlay|aperture-cloud)\/|src\/routes\/api\/(?:billing\/|admin\/billing\.)|src\/lib\/billing\/(?:polar|paddle|stripe|subscription|team[.-]|checkout|seat-plan|sales-open|launch-readiness)|src\/components\/site\/(?:pricing-table|billing-card|billing-usage|team-console)\.|scripts\/check-polar)|(?:^|\/)\.env(?:\.|$)/i;
  if (
    !paths.includes("scripts/community-release.ts") ||
    !paths.includes("LICENSE") ||
    paths.some((p) => forbidden.test(p))
  )
    throw new Error("Release refused: missing community marker or restricted path in " + target);
  const found = run([
    "grep",
    "-ilE",
    "-e",
    "(POLAR|PADDLE)_(ACCESS_TOKEN|WEBHOOK_SECRET|API_KEY)|api[.](polar[.]sh|paddle[.]com|stripe[.]com)|startPolarCheckout|openPolarPortal|handlePolarWebhookRequest|paidPlansForSale[[:space:]]*=[[:space:]]*true|/api/billing/|@polar-sh/sdk|export (const|function) setPlan[[:space:](]",
    target,
    "--",
    "src",
    "server",
    "scripts",
    "packages",
    "public",
    "package.json",
    ":(exclude)scripts/community-release.ts",
    ":(exclude)**/*.test.*",
    ":(exclude)**/*.md",
  ]);
  // git grep exits 1 only for a successful search with zero matches.
  if (found.status !== 1)
    throw new Error(
      "Release refused: payment integration found or source scan unavailable for " + target,
    );
}
