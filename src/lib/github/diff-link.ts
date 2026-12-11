/**
 * Where a file's change is on a pull request's Files tab: GitHub names each file's place by the
 * SHA-256 of its path (`#diff-<hex>`; checked against a real pull request's page). Node only, for
 * the hash: /check makes these on the server, Agent Check in its action.
 */
// Relative imports only, so Agent Check's bundle can take this file as it is.
import { createHash } from "node:crypto";

export type PullPlace = { repo: string; number: number; server?: string };

/** With `line`, the link opens that line of the new file (`R<line>`), as GitHub's own line links do. */
export function pullFileLink(pull: PullPlace, path: string, line?: number): string {
  const server = (pull.server || "https://github.com").replace(/\/+$/, "");
  const anchor = createHash("sha256").update(path).digest("hex");
  const at = line && line > 0 ? `R${line}` : "";
  return `${server}/${pull.repo}/pull/${pull.number}/files#diff-${anchor}${at}`;
}
