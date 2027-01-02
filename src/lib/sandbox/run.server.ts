/** Community builds validate the request and explain where to run tests without spending hosted compute. */
import { planRun, sandboxAsk } from "./policy.ts";
import type { SandboxRunner } from "./runner.ts";
import type { Sql } from "@/lib/db";
import type { WorkspaceFiles } from "../workspace/sync.ts";
import { operatorCredentialFloor } from "../security/credential-floor.ts";
import { sanitizeFileMap } from "../security/redact.ts";
import { validApprovalId } from "./approval.ts";

export type RunContext = {
  userId: string;
  runner: SandboxRunner | null;
  files: WorkspaceFiles;
  signal?: AbortSignal;
  /** A person approved a run that would otherwise be refused. The closed env never needs it. */
  approvalId?: string;
  projectId?: string | null;
};

/**
 * Run one script and answer as the agent should read it.
 *
 * Never throws: an unavailable backend, a spent allowance and a failing test
 * all come back as text the next step can act on.
 */
export async function runScript(
  ctx: RunContext,
  script: string,
  _timeoutMs?: number,
  database?: Sql,
): Promise<{ text: string; passed: boolean; counted: boolean; ran: boolean; full?: string }> {
  const files = sanitizeFileMap(ctx.files);
  const plan = planRun(files, script);
  if (!plan.ok) return { text: plan.error, passed: false, counted: false, ran: false };

  const ask = sandboxAsk(files, script);
  if (ask && !validApprovalId(ctx.approvalId)) {
    return {
      text: `Needs approval before it runs: \`${script}\` would reach ${ask.hosts.join(", ")}, outside the package registries. The script is \`${ask.body}\`. It does not run until the person allows that card.`,
      passed: false,
      counted: false,
      ran: false,
    };
  }
  if (ctx.projectId) {
    try {
      const sql = database ?? (await (await import("@/lib/db")).getSql());
      const allowed = await sql.query(
        `select p.id from user_projects p
          left join project_execution_policies ep on ep.user_id=p.user_id and ep.project_id=p.id
          where p.id=$1 and p.user_id=$2 and coalesce(ep.allow_scripts,true)
            and not aperture_project_held(p.user_id,p.id,$3::timestamptz)`,
        [ctx.projectId, ctx.userId, operatorCredentialFloor()],
      );
      if (!allowed.length)
        return {
          text: "Blocked by this project's execution policy or unavailable project.",
          passed: false,
          counted: false,
          ran: false,
        };
    } catch {
      // Failed policy or credential-floor verification cannot authorize a run.
      // Do not expose DB connection or statement details to the agent.
      return {
        text: "Could not verify this project's execution policy. Nothing was run.",
        passed: false,
        counted: false,
        ran: false,
      };
    }
  }
  return {
    text: "The server sandbox is not on this plan. Run tests in your browser or your own CI with Agent Check.",
    passed: false,
    counted: false,
    ran: false,
  };
}

export async function resolveRunner(): Promise<SandboxRunner | null> {
  return null;
}
