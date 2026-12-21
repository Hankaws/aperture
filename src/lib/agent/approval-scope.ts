/** Session approvals are valid only in the project where the person granted them. */
export type ScriptApproval = {
  script: string;
  hosts: string[];
  projectId: string | null;
};

export function approvalsForProject(
  approvals: readonly ScriptApproval[],
  projectId: string | null,
): ScriptApproval[] {
  return approvals.filter((approval) => approval.projectId === projectId);
}

export function hasScriptApproval(
  approvals: readonly ScriptApproval[],
  projectId: string | null,
  script: string,
  hosts: readonly string[],
): boolean {
  return approvals.some(
    (approval) =>
      approval.projectId === projectId &&
      approval.script === script &&
      hosts.every((host) => approval.hosts.includes(host)),
  );
}
