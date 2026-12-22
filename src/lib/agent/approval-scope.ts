import { exactHosts, validApprovalId } from "../sandbox/approval.ts";
import type { AgentInput } from "./types.ts";

/** Only an explicitly forwarded server-issued token may request escalation.
 * This client-side/loop check is not authorization; the runner consumes it. */
export type ScriptApproval = {
  script: string;
  hosts: string[];
  projectId: string | null;
  approvalId: string;
};

export function scriptApprovalFor(
  input: AgentInput,
  script: string,
  hosts: readonly string[],
): string | undefined {
  if (
    input.unattended ||
    input.mode !== "composer" ||
    input.agentId ||
    input.role ||
    input.workers?.length
  )
    return undefined;
  return input.approvedScripts?.find(
    (row) =>
      row.projectId === (input.projectId ?? null) &&
      row.script === script &&
      validApprovalId(row.approvalId) &&
      exactHosts(row.hosts, hosts),
  )?.approvalId;
}
